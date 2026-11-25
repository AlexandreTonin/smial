import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { claudeCodeRules } from "../adapters/claude-code-permissions";
import { readBlock } from "../build/markdown";
import { claudeCodePaths, type Env, type Scope } from "../paths";
import { expandHome } from "../smialfile/load";
import { emptyImport, findRules, findSkills, importHook, importRules, importServer, isObject, linkTarget, nativeServerWithoutCredentials, pushNative, readJsonFile, setNative, settingsEnvWithoutCredentials, type Imported } from "./shared";

const TARGET = "claude-code";
const SERVER_KEYS = ["type", "command", "args", "env", "url", "headers"];

async function instructions(file: string, scope: Scope, env: Env): Promise<string | undefined> {
  const content = await readFile(file, "utf8").catch(() => undefined);
  const lines = (content ?? "").trim().split("\n");
  const reference = (content && readBlock(content)) ?? (lines.length === 1 && lines[0]!.startsWith("@") ? lines[0] : undefined);
  if (reference?.startsWith("@")) return resolve(dirname(file), expandHome(reference.slice(1), env.home));
  if (content?.trim()) return linkTarget(file);
  return scope === "project" ? linkTarget(join(env.project, "AGENTS.md")) : undefined;
}

function reverse(rule: string): string | undefined {
  const [, tool, pattern] = /^(\w+)\((.+)\)$/.exec(rule) ?? [];
  if (tool === "Bash") return `shell(${pattern})`;
  if (tool === "Read") return `read(${pattern})`;
  if (tool === "Edit" || tool === "Write") return `write(${pattern})`;
  if (tool === "WebFetch" && pattern!.startsWith("domain:")) return `web(${pattern!.slice(7)})`;
  const [, server, name] = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(rule) ?? [];
  if (server) return `mcp(${server}/${name})`;
  return /^mcp__[^_]+(?:_[^_]+)*$/.test(rule) ? `mcp(${rule.slice(5)}/*)` : undefined;
}

function servers(config: Record<string, unknown>, imported: Imported): void {
  for (const [name, raw] of Object.entries(isObject(config.mcpServers) ? config.mcpServers : {})) {
    const type = isObject(raw) ? raw.type : undefined;
    const known = type === undefined || (type === "stdio" && typeof raw.command === "string") || (type === "http" && typeof raw.url === "string");
    if (!known || !importServer(name, raw, "url", SERVER_KEYS, imported)) setNative(imported.native, ["mcp", "mcpServers", name], nativeServerWithoutCredentials(name, raw, TARGET, imported));
  }
}

function hooks(settings: Record<string, unknown>, scope: Scope, env: Env, imported: Imported): void {
  for (const [event, entries] of Object.entries(isObject(settings.hooks) ? settings.hooks : {})) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      const command = isObject(entry) && Array.isArray(entry.hooks) && entry.hooks.length === 1 ? entry.hooks[0]?.command : undefined;
      if (!importHook(entry, command, TARGET, scope, env, imported)) pushNative(imported.native, ["settings", "hooks", event], entry);
    }
  }
}

export async function importClaudeCode(scope: Scope, env: Env): Promise<Imported> {
  const imported = emptyImport(TARGET);
  const paths = claudeCodePaths(scope, env);
  imported.instructions = await instructions(paths.instructions, scope, env);
  imported.skills = await findSkills([paths.skills]);
  servers(await readJsonFile(paths.mcp, imported.warnings), imported);
  const settings = await readJsonFile(paths.settings, imported.warnings);
  const { permissions, hooks: _, ...others } = settings;
  importRules(isObject(permissions) ? permissions : {}, reverse, (rule) => claudeCodeRules(rule), imported, ["settings", "permissions"]);
  hooks(settings, scope, env, imported);
  if (isObject(others.env)) {
    others.env = settingsEnvWithoutCredentials(others.env, imported);
    if (!Object.keys(others.env).length) delete others.env;
  }
  for (const [key, value] of Object.entries(others)) setNative(imported.native, ["settings", key], value);
  await findRules(paths.rules, imported);
  return imported;
}
