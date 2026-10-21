import { adapters } from "../adapters";
import { hashOf, itemId, type Loss } from "../items";
import { manifestPath, selectScopes, smialfilePath, type Env, type Scope } from "../paths";
import { resolveSmialfile } from "../smialfile/inherit";
import type { Target } from "../smialfile/schema";
import { apply } from "./apply";
import { readCurrent } from "./disk";
import { readManifest, writeManifest, type Manifest } from "./manifest";
import { forced, reconcile, type Change } from "./reconcile";

export type BuildOptions = { scope?: Scope; target?: Target; force?: boolean; dryRun?: boolean };
export type ScopeResult = { scope: Scope; changes: Change[]; losses: Loss[]; warnings: string[] };
export type BuildResult = { scopes: ScopeResult[]; conflicts: Change[]; written: boolean };

function nextManifest(changes: Change[]): Manifest {
  const kept = changes.filter(({ action }) => action !== "remove");
  return { version: 1, items: Object.fromEntries(kept.map(({ item }) => [itemId(item), { item, hash: hashOf(item.value) }])) };
}

async function planScope(scope: Scope, env: Env, options: BuildOptions): Promise<ScopeResult> {
  const { smialfile, warnings } = await resolveSmialfile(smialfilePath(scope, env), env.home);
  const targets = (smialfile.targets ?? []).filter((target) => !options.target || target === options.target);
  const results = targets.map((target) => ({ target, output: adapters[target]?.(smialfile, scope, env) }));
  for (const { target, output } of results) if (!output) warnings.push(`${target}: not supported yet; skipped`);
  const items = results.flatMap(({ output }) => output?.items ?? []);
  const losses = results.flatMap(({ output }) => output?.losses ?? []);
  const changes = await reconcile(items, await readManifest(manifestPath(scope, env)), readCurrent);
  return { scope, changes: options.force ? changes.map(forced) : changes, losses, warnings };
}

export async function build(env: Env, options: BuildOptions = {}): Promise<BuildResult> {
  const scopes: ScopeResult[] = [];
  for (const scope of await selectScopes(options.scope, env)) scopes.push(await planScope(scope, env, options));
  const conflicts = scopes.flatMap(({ changes }) => changes.filter(({ action }) => action === "conflict"));
  const written = !options.dryRun && conflicts.length === 0;
  if (written) {
    for (const { scope, changes } of scopes) {
      await apply(changes);
      await writeManifest(manifestPath(scope, env), nextManifest(changes));
    }
  }
  return { scopes, conflicts, written };
}
