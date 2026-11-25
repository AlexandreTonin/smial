import { basename, dirname, join, relative } from "node:path";
import { agentTimeout, hookCommand, isToolEvent, matchOf, NATIVE_EVENTS, TOOL_NAMES } from "../hooks/tools";
import { itemId, type Item, type Loss } from "../items";
import { antigravityPaths, type Env, type Scope } from "../paths";
import type { McpServer, Smialfile } from "../smialfile/schema";
import type { Adapter } from ".";
import { antigravityRule, type List } from "./antigravity-permissions";
import { isInside, portable } from "./claude-code";
import { nativeItems } from "./native";

const TARGET = "antigravity";

function link(file: string, target: string, scope: Scope, env: Env): Item {
  return { kind: "link", file, value: scope === "project" && isInside(target, env.project) ? relative(dirname(file), target) : target };
}

function instructions(smialfile: Smialfile, scope: Scope, env: Env): Item[] {
  const file = antigravityPaths(scope, env).instructions;
  const source = smialfile.native?.[TARGET]?.instructions ?? smialfile.instructions;
  if (!source || source === file) return [];
  return [link(file, source, scope, env)];
}

function skills(smialfile: Smialfile, scope: Scope, env: Env): Item[] {
  return antigravityPaths(scope, env).skills.flatMap((dir) =>
    (smialfile.skills ?? []).filter((skill) => skill !== join(dir, basename(skill))).map((skill) => link(join(dir, basename(skill)), skill, scope, env)),
  );
}

const SECRET = /\$\{[A-Z_][A-Z0-9_]*\}/;
const INHERITED = /^\$\{([A-Z_][A-Z0-9_]*)\}$/;

function withoutSecrets(name: string, field: "env" | "headers", values: Record<string, string> | undefined, losses: Loss[]) {
  if (!values) return undefined;
  const kept = Object.entries(values).filter(([key, value]) => {
    if (!SECRET.test(value)) return true;
    const inherited = field === "env" && INHERITED.exec(value)?.[1] === key;
    losses.push({
      target: TARGET,
      item: `mcp.${name}.${field}.${key}`,
      original: value,
      result: "omitted",
      reason: inherited
        ? "Antigravity does not expand ${VAR}; the server inherits the value from the environment set by smial run"
        : `Antigravity does not expand \${VAR} and secret values are never written to disk; set this ${field === "env" ? "variable" : "header"} manually`,
    });
    return false;
  });
  return kept.length ? Object.fromEntries(kept) : undefined;
}

function server(name: string, config: McpServer, losses: Loss[], scope: Scope, env: Env): Record<string, unknown> {
  if (config.url) {
    const headers = withoutSecrets(name, "headers", config.headers, losses);
    return { serverUrl: config.url, ...(headers && { headers }) };
  }
  const variables = withoutSecrets(name, "env", config.env, losses);
  return {
    command: portable(config.command!, scope, env),
    ...(config.args && { args: config.args.map((arg) => portable(arg, scope, env)) }),
    ...(variables && { env: variables }),
    ...(config.cwd && { cwd: portable(config.cwd, scope, env) }),
  };
}

function mcp(smialfile: Smialfile, scope: Scope, env: Env): { items: Item[]; losses: Loss[] } {
  const file = antigravityPaths(scope, env).mcp;
  const losses: Loss[] = [];
  const items = Object.entries(smialfile.mcp ?? {}).map(
    ([name, config]): Item => ({ kind: "json", file, path: ["mcpServers", name], value: server(name, config, losses, scope, env) }),
  );
  return { items, losses };
}

const LISTS: List[] = ["allow", "ask", "deny"];

function permissions(smialfile: Smialfile, scope: Scope, env: Env): { items: Item[]; losses: Loss[] } {
  const file = antigravityPaths(scope, env).settings;
  const items: Item[] = [];
  const losses: Loss[] = [];
  for (const list of LISTS) {
    (smialfile.permissions?.[list] ?? []).forEach((rule, index) => {
      const loss = (result: string, reason: string, weaker = false) =>
        losses.push({ target: TARGET, item: `permissions.${list}[${index}]`, original: rule, result, reason, ...(weaker && { weaker }) });
      if (!file) return loss("ignored", "Antigravity has no project-level permissions file; declare the rule in the user Smialfile", list !== "allow");
      const { rules, exact, reason } = antigravityRule(rule, list, env.home);
      if (!exact && list === "allow") return loss("omitted", `${reason}; the translation would be more permissive`);
      if (!exact) loss(`approximated: ${rules.join(", ")}`, `${reason}; the translation is more restrictive`);
      for (const value of rules) items.push({ kind: "json-entry", file, path: ["permissions", list], value });
    });
  }
  const unique = new Map(items.map((item) => [itemId(item), item]));
  return { items: [...unique.values()], losses };
}

function hooks(smialfile: Smialfile, scope: Scope, env: Env): { items: Item[]; losses: Loss[] } {
  const file = antigravityPaths(scope, env).hooks;
  const items: Item[] = [];
  const losses: Loss[] = [];
  (smialfile.hooks ?? []).forEach((hook, index) => {
    const declared = matchOf(hook);
    const match = declared?.filter((action) => TOOL_NAMES.antigravity[action].length);
    if (declared && match!.length < declared.length) {
      losses.push({
        target: TARGET,
        item: `hooks[${index}].match`,
        original: "mcp",
        result: match!.length ? "ignored" : "omitted",
        reason: "Antigravity does not document the tool names of MCP servers, so the hook cannot match them",
      });
      if (!match!.length) return;
    }
    const names = match?.flatMap((action) => TOOL_NAMES.antigravity[action]);
    const handler = { type: "command", command: hookCommand(TARGET, hook, match, scope === "project" ? env.project : undefined), timeout: agentTimeout(hook) };
    const value = isToolEvent(hook.event) ? { matcher: names ? `^(${names.join("|")})$` : "*", hooks: [handler] } : handler;
    items.push({ kind: "json-entry", file, path: ["smial", NATIVE_EVENTS[hook.event]], value });
  });
  return { items, losses };
}

export const antigravity: Adapter = (smialfile, scope, env) => {
  const servers = mcp(smialfile, scope, env);
  const rules = permissions(smialfile, scope, env);
  const handlers = hooks(smialfile, scope, env);
  const items = [...instructions(smialfile, scope, env), ...skills(smialfile, scope, env), ...servers.items, ...rules.items, ...handlers.items];
  const { hooks: hooksFile, mcp: mcpFile, settings, rules: rulesDir } = antigravityPaths(scope, env);
  const native = nativeItems(TARGET, smialfile, { hooks: hooksFile, mcp: mcpFile, settings, rules: rulesDir }, items);
  return { items: native.items, losses: [...servers.losses, ...rules.losses, ...handlers.losses, ...native.losses] };
};
