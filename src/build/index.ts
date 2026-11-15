import { adapters } from "../adapters";
import { hashOf, itemId, type Loss } from "../items";
import { manifestPath, selectScopes, smialfilePath, type Env, type Scope } from "../paths";
import { resolveSmialfile } from "../smialfile/inherit";
import type { Target } from "../smialfile/schema";
import { apply } from "./apply";
import { readCurrent } from "./disk";
import { readManifest, writeManifest, type Manifest, type ManifestEntry } from "./manifest";
import { forced, reconcile, type Change } from "./reconcile";

export type BuildOptions = { scope?: Scope; target?: Target; force?: boolean; dryRun?: boolean };
export type ScopeResult = { scope: Scope; changes: Change[]; losses: Loss[]; warnings: string[]; manifest: Manifest };
export type BuildResult = { scopes: ScopeResult[]; conflicts: Change[]; written: boolean };

const ownerOf = (entry: ManifestEntry): Target => entry.target ?? "claude-code";

function nextManifest(changes: Change[], owners: Map<string, Target>, untouched: [string, ManifestEntry][]): Manifest {
  const kept = changes.filter(({ action }) => action !== "remove");
  const entries = kept.map(({ item }): [string, ManifestEntry] => [itemId(item), { item, hash: hashOf(item.value), target: owners.get(itemId(item)) }]);
  return { version: 1, items: Object.fromEntries([...untouched, ...entries]) };
}

async function planScope(scope: Scope, env: Env, options: BuildOptions): Promise<ScopeResult> {
  const { smialfile, warnings } = await resolveSmialfile(smialfilePath(scope, env), env.home);
  const targets = (smialfile.targets ?? []).filter((target) => !options.target || target === options.target);
  const outputs = targets.map((target) => ({ target, ...adapters[target](smialfile, scope, env) }));
  const items = outputs.flatMap(({ items }) => items);
  const losses = outputs.flatMap(({ losses }) => losses);
  const owners = new Map(outputs.flatMap(({ target, items }) => items.map((item): [string, Target] => [itemId(item), target])));
  const recorded = Object.entries((await readManifest(manifestPath(scope, env))).items);
  const inTarget = ([, entry]: [string, ManifestEntry]) => !options.target || ownerOf(entry) === options.target;
  const planned = await reconcile(items, { version: 1, items: Object.fromEntries(recorded.filter(inTarget)) }, readCurrent);
  const changes = options.force ? planned.map(forced) : planned;
  return { scope, changes, losses, warnings, manifest: nextManifest(changes, owners, recorded.filter((entry) => !inTarget(entry))) };
}

export async function build(env: Env, options: BuildOptions = {}): Promise<BuildResult> {
  const scopes: ScopeResult[] = [];
  for (const scope of await selectScopes(options.scope, env)) scopes.push(await planScope(scope, env, options));
  const conflicts = scopes.flatMap(({ changes }) => changes.filter(({ action }) => action === "conflict"));
  const written = !options.dryRun && conflicts.length === 0;
  if (written) {
    for (const { scope, changes, manifest } of scopes) {
      await apply(changes);
      await writeManifest(manifestPath(scope, env), manifest);
    }
  }
  return { scopes, conflicts, written };
}
