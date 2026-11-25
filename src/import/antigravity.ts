import { antigravityRule } from "../adapters/antigravity-permissions";
import { antigravityPaths, type Env, type Scope } from "../paths";
import { emptyImport, findRules, findSkills, importHook, importRules, importServer, isObject, linkTarget, nativeServerWithoutCredentials, pushNative, readJsonFile, setNative, type Imported } from "./shared";

const TARGET = "antigravity";
const SERVER_KEYS = ["command", "args", "env", "cwd", "serverUrl", "headers"];

function reverse(rule: string): string | undefined {
  const [, action, pattern] = /^(\w+)\((.+)\)$/.exec(rule) ?? [];
  if (action === "command") return pattern === "*" || pattern!.startsWith("regex:") ? undefined : `shell(${pattern} *)`;
  if (action === "read_file") return `read(${pattern === "*" ? "**" : pattern})`;
  if (action === "write_file") return `write(${pattern === "*" ? "**" : pattern})`;
  if (action === "read_url" || action === "execute_url") return `web(${pattern})`;
  return action === "mcp" && pattern!.includes("/") ? `mcp(${pattern})` : undefined;
}

function forward(rule: string, list: "allow" | "ask" | "deny", home: string): string[] {
  const { rules, exact } = antigravityRule(rule, list, home);
  return exact || list !== "allow" ? rules : [];
}

function hooks(config: Record<string, unknown>, scope: Scope, env: Env, imported: Imported): void {
  for (const [name, definition] of Object.entries(config)) {
    if (name !== "smial" || !isObject(definition)) {
      setNative(imported.native, ["hooks", name], definition);
      continue;
    }
    for (const [event, entries] of Object.entries(definition)) {
      if (!Array.isArray(entries)) {
        setNative(imported.native, ["hooks", name, event], entries);
        continue;
      }
      for (const entry of entries) {
        const command = isObject(entry) ? (Array.isArray(entry.hooks) && entry.hooks.length === 1 ? entry.hooks[0]?.command : entry.command) : undefined;
        if (!importHook(entry, command, TARGET, scope, env, imported)) pushNative(imported.native, ["hooks", name, event], entry);
      }
    }
  }
}

export async function importAntigravity(scope: Scope, env: Env): Promise<Imported> {
  const imported = emptyImport(TARGET);
  const paths = antigravityPaths(scope, env);
  imported.instructions = await linkTarget(paths.instructions);
  imported.skills = await findSkills(paths.skills);
  const config = await readJsonFile(paths.mcp, imported.warnings);
  for (const [name, raw] of Object.entries(isObject(config.mcpServers) ? config.mcpServers : {})) {
    if (!importServer(name, raw, "serverUrl", SERVER_KEYS, imported)) setNative(imported.native, ["mcp", "mcpServers", name], nativeServerWithoutCredentials(name, raw, TARGET, imported));
  }
  hooks(await readJsonFile(paths.hooks, imported.warnings), scope, env, imported);
  const { permissions, ...others } = await readJsonFile(paths.settings, imported.warnings);
  importRules(isObject(permissions) ? permissions : {}, reverse, (rule, list) => forward(rule, list, env.home), imported, ["settings", "permissions"]);
  for (const [key, value] of Object.entries(others)) setNative(imported.native, ["settings", key], value);
  await findRules(paths.rules, imported);
  return imported;
}
