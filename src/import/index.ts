import { realpathSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, sep } from "node:path";
import { stringify } from "yaml";
import { adapters } from "../adapters";
import { stableStringify } from "../items";
import { smialfilePath, type Env, type Scope } from "../paths";
import { parseEnv } from "../secrets";
import { parseSmialfile } from "../smialfile/load";
import type { McpServer, Smialfile, Target } from "../smialfile/schema";
import { importAntigravity } from "./antigravity";
import { importClaudeCode } from "./claude-code";
import { LISTS, setNative, type Imported } from "./shared";

export type ImportOptions = { from?: Target[]; prefer?: Target; scope?: Scope; out?: string; force?: boolean };
export type ImportResult = { file: string; envFile?: string; smialfile: Smialfile; warnings: string[] };

const IMPORTERS: Record<Target, (scope: Scope, env: Env) => Promise<Imported>> = { "claude-code": importClaudeCode, antigravity: importAntigravity };

const isEmpty = (imported: Imported) =>
  !imported.instructions && !imported.skills.length && !Object.keys(imported.mcp).length && !imported.hooks.length &&
  LISTS.every((list) => !imported.permissions[list].length) && !Object.keys(imported.native).length;

function nativeServer(target: Target, name: string, server: McpServer, scope: Scope, env: Env): unknown {
  return adapters[target]({ version: 1, targets: [target], mcp: { [name]: server } }, scope, env).items[0]!.value;
}

const real = (path: string) => { try { return realpathSync(path); } catch { return path; } };

function combine(sources: Imported[], scope: Scope, env: Env): { merged: Omit<Imported, "target">; warnings: string[] } {
  const [preferred, ...others] = sources as [Imported, ...Imported[]];
  const warnings = sources.flatMap(({ target, warnings }) => warnings.map((warning) => `${target}: ${warning}`));
  const merged = structuredClone({ ...preferred, native: { [preferred.target]: preferred.native } });
  for (const other of others) {
    if (other.instructions && merged.instructions && real(other.instructions) !== real(merged.instructions)) {
      setNative(other.native, ["instructions"], other.instructions);
      warnings.push(`instructions differ: ${merged.instructions} (${preferred.target}) became canonical and ${other.instructions} went to native.${other.target}`);
    }
    merged.instructions ??= other.instructions;
    for (const skill of other.skills) {
      const same = merged.skills.find((existing) => basename(existing) === basename(skill));
      if (!same) merged.skills.push(skill);
      else if (real(same) !== real(skill)) warnings.push(`skills: ${basename(skill)} differs between agents; kept ${same} (${preferred.target})`);
    }
    for (const [name, server] of Object.entries(other.mcp)) {
      if (!merged.mcp[name]) merged.mcp[name] = server;
      else if (stableStringify(merged.mcp[name]) !== stableStringify(server)) {
        setNative(other.native, ["mcp", "mcpServers", name], nativeServer(other.target, name, server, scope, env));
        warnings.push(`mcp.${name} differs between agents: ${preferred.target} became canonical and the ${other.target} version went to native.${other.target}`);
      }
    }
    for (const hook of other.hooks) if (!merged.hooks.some((existing) => stableStringify(existing) === stableStringify(hook))) merged.hooks.push(hook);
    for (const list of LISTS) merged.permissions[list] = [...new Set([...merged.permissions[list], ...other.permissions[list]])];
    for (const [name, value] of Object.entries(other.secrets)) {
      if (merged.secrets[name] !== undefined && merged.secrets[name] !== value) warnings.push(`${name} has different values in the agents; kept the one from ${preferred.target}`);
    }
    Object.assign(merged.secrets, { ...other.secrets, ...merged.secrets });
    merged.secretNames.push(...other.secretNames);
    merged.native[other.target] = other.native;
  }
  return { merged, warnings };
}

function relativeTo(base: string, home: string) {
  return (path: string) => {
    if (path === base || path.startsWith(base + sep)) return `./${relative(base, path)}`;
    return path.startsWith(home + sep) ? `~/${relative(home, path)}` : path;
  };
}

function toSmialfile(merged: Omit<Imported, "target">, targets: Target[], base: string, home: string): Record<string, unknown> {
  const rel = relativeTo(base, home);
  const relRun = (run: string) => [rel(run.split(" ")[0]!), ...run.split(" ").slice(1)].join(" ");
  const permissions = Object.fromEntries(LISTS.filter((list) => merged.permissions[list].length).map((list) => [list, merged.permissions[list]]));
  const native = Object.fromEntries(
    Object.entries(merged.native)
      .filter(([, block]) => Object.keys(block).length)
      .map(([target, block]) => [target, typeof block.instructions === "string" ? { ...block, instructions: rel(block.instructions) } : block]),
  );
  const secrets = [...new Set(merged.secretNames)].sort();
  return {
    version: 1,
    targets,
    ...(merged.instructions && { instructions: rel(merged.instructions) }),
    ...(merged.skills.length && { skills: merged.skills.map(rel) }),
    ...(secrets.length && { secrets }),
    ...(Object.keys(merged.mcp).length && { mcp: merged.mcp }),
    ...(merged.hooks.length && { hooks: merged.hooks.map((hook) => ({ ...hook, run: relRun(hook.run) })) }),
    ...(Object.keys(permissions).length && { permissions }),
    ...(Object.keys(native).length && { native }),
  };
}

async function writeSecrets(file: string, secrets: Record<string, string>): Promise<string[]> {
  const existing = parseEnv(await readFile(file, "utf8").catch(() => ""));
  const added = Object.entries(secrets).filter(([name]) => existing[name] === undefined);
  if (added.length) await appendFile(file, added.map(([name, value]) => `${name}=${JSON.stringify(value)}\n`).join(""));
  return added.map(([name]) => name);
}

export async function importConfig(env: Env, options: ImportOptions = {}): Promise<ImportResult> {
  const scope = options.scope ?? "project";
  const file = options.out ?? smialfilePath(scope, env);
  const exists = await readFile(file, "utf8").then(() => true, () => false);
  if (exists && !options.force) throw new Error(`${file} already exists; use --force to overwrite it`);
  const from = options.from ?? (["claude-code", "antigravity"] as Target[]);
  const prefer = options.prefer ?? from[0]!;
  if (!from.includes(prefer)) throw new Error(`--prefer ${prefer} is not in --from ${from.join(",")}`);
  const ordered = [prefer, ...from.filter((target) => target !== prefer)];
  const sources = (await Promise.all(ordered.map((target) => IMPORTERS[target](scope, env)))).filter((imported) => !isEmpty(imported));
  if (!sources.length) throw new Error(`no ${from.join(" or ")} configuration found in the ${scope} scope`);
  const { merged, warnings } = combine(sources, scope, env);
  const targets = from.filter((target) => sources.some((source) => source.target === target));
  const document = toSmialfile(merged, targets, dirname(file), env.home);
  const text = stringify(document, { lineWidth: 0 });
  const smialfile = parseSmialfile(text, file, env.home);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
  if (!Object.keys(merged.secrets).length) return { file, smialfile, warnings };
  const envFile = join(dirname(file), ".env");
  const added = await writeSecrets(envFile, merged.secrets);
  if (added.length) warnings.push(`${added.join(", ")}: secret values written to ${envFile}; keep this file out of version control`);
  return { file, envFile, smialfile, warnings };
}
