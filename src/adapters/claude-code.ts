import { realpathSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import type { Item, Loss } from "../items";
import { claudeCodePaths, type Env, type Scope } from "../paths";
import type { McpServer, Smialfile } from "../smialfile/schema";
import type { Adapter } from ".";
import { agentTimeout, hookCommand, isToolEvent, matchOf, NATIVE_EVENTS, TOOL_NAMES } from "../hooks/tools";
import { claudeCodeRules } from "./claude-code-permissions";
import { nativeItems } from "./native";

export function isInside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return !rel.startsWith("..") && !rel.startsWith(sep);
}

export function importPath(target: string, from: string, scope: Scope, env: Env): string {
  if (scope === "project" && isInside(target, env.project)) return relative(dirname(from), target);
  if (scope === "user" && isInside(target, env.home)) return `~/${relative(env.home, target)}`;
  return target;
}

// CLAUDE.md may already be a symlink to the instructions file; importing it into itself would loop.
function sameFile(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

function instructions(smialfile: Smialfile, scope: Scope, env: Env): Item[] {
  const file = claudeCodePaths(scope, env).instructions;
  const source = smialfile.native?.["claude-code"]?.instructions ?? smialfile.instructions;
  if (!source || source === file || sameFile(source, file)) return [];
  return [{ kind: "block", file, value: `@${importPath(source, file, scope, env)}` }];
}

function skills(smialfile: Smialfile, scope: Scope, env: Env): Item[] {
  const dir = claudeCodePaths(scope, env).skills;
  return (smialfile.skills ?? []).filter((skill) => skill !== join(dir, basename(skill))).map((skill) => ({
    kind: "link",
    file: join(dir, basename(skill)),
    value: scope === "project" && isInside(skill, env.project) ? relative(dir, skill) : skill,
  }));
}

export function portable(value: string, scope: Scope, env: Env): string {
  if (scope === "project" && value === env.project) return ".";
  return scope === "project" && value.startsWith(env.project + sep) ? `./${relative(env.project, value)}` : value;
}

function server(config: McpServer, scope: Scope, env: Env): Record<string, unknown> {
  if (config.url) return { type: "http", url: config.url, ...(config.headers && { headers: config.headers }) };
  return {
    type: "stdio",
    command: portable(config.command!, scope, env),
    ...(config.args && { args: config.args.map((arg) => portable(arg, scope, env)) }),
    ...(config.env && { env: config.env }),
  };
}

function mcp(smialfile: Smialfile, scope: Scope, env: Env): { items: Item[]; losses: Loss[] } {
  const file = claudeCodePaths(scope, env).mcp;
  const entries = Object.entries(smialfile.mcp ?? {});
  return {
    items: entries.map(([name, config]) => ({ kind: "json", file, path: ["mcpServers", name], value: server(config, scope, env) })),
    losses: entries
      .filter(([, config]) => config.cwd)
      .map(([name, config]) => ({
        target: "claude-code",
        item: `mcp.${name}.cwd`,
        original: config.cwd!,
        result: "ignored",
        reason: "Claude Code has no working directory setting for MCP servers; the server starts in the directory where claude runs",
      })),
  };
}

const LISTS = ["allow", "ask", "deny"] as const;

function permissions(smialfile: Smialfile, scope: Scope, env: Env): Item[] {
  const file = claudeCodePaths(scope, env).settings;
  return LISTS.flatMap((list) =>
    [...new Set((smialfile.permissions?.[list] ?? []).flatMap(claudeCodeRules))].map(
      (value): Item => ({ kind: "json-entry", file, path: ["permissions", list], value }),
    ),
  );
}

function hooks(smialfile: Smialfile, scope: Scope, env: Env): Item[] {
  const file = claudeCodePaths(scope, env).settings;
  return (smialfile.hooks ?? []).map((hook): Item => {
    const match = matchOf(hook);
    const handler = { type: "command", command: hookCommand("claude-code", hook, match, scope === "project" ? env.project : undefined), timeout: agentTimeout(hook) };
    const matcher = match ? match.flatMap((action) => TOOL_NAMES["claude-code"][action]).join("|") : "*";
    const value = isToolEvent(hook.event) ? { matcher, hooks: [handler] } : { hooks: [handler] };
    return { kind: "json-entry", file, path: ["hooks", NATIVE_EVENTS[hook.event]], value };
  });
}

export const claudeCode: Adapter = (smialfile, scope, env) => {
  const servers = mcp(smialfile, scope, env);
  const items = [
    ...instructions(smialfile, scope, env),
    ...skills(smialfile, scope, env),
    ...servers.items,
    ...permissions(smialfile, scope, env),
    ...hooks(smialfile, scope, env),
  ];
  const { settings, mcp: mcpFile, rules } = claudeCodePaths(scope, env);
  const native = nativeItems("claude-code", smialfile, { settings, mcp: mcpFile, rules }, items);
  return { items: native.items, losses: [...servers.losses, ...native.losses] };
};
