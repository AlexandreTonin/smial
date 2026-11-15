import { basename, dirname, join, relative } from "node:path";
import type { Item, Loss } from "../items";
import { antigravityPaths, type Env, type Scope } from "../paths";
import type { McpServer, Smialfile } from "../smialfile/schema";
import type { Adapter } from ".";
import { isInside } from "./claude-code";

const TARGET = "antigravity";

function link(file: string, target: string, scope: Scope, env: Env): Item {
  return { kind: "link", file, value: scope === "project" && isInside(target, env.project) ? relative(dirname(file), target) : target };
}

function instructions(smialfile: Smialfile, scope: Scope, env: Env): Item[] {
  const file = antigravityPaths(scope, env).instructions;
  if (!smialfile.instructions || smialfile.instructions === file) return [];
  return [link(file, smialfile.instructions, scope, env)];
}

function skills(smialfile: Smialfile, scope: Scope, env: Env): Item[] {
  return antigravityPaths(scope, env).skills.flatMap((dir) =>
    (smialfile.skills ?? []).map((skill) => link(join(dir, basename(skill)), skill, scope, env)),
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

function server(name: string, config: McpServer, losses: Loss[]): Record<string, unknown> {
  if (config.url) {
    const headers = withoutSecrets(name, "headers", config.headers, losses);
    return { serverUrl: config.url, ...(headers && { headers }) };
  }
  const env = withoutSecrets(name, "env", config.env, losses);
  return { command: config.command, ...(config.args && { args: config.args }), ...(env && { env }), ...(config.cwd && { cwd: config.cwd }) };
}

function mcp(smialfile: Smialfile, scope: Scope, env: Env): { items: Item[]; losses: Loss[] } {
  const file = antigravityPaths(scope, env).mcp;
  const losses: Loss[] = [];
  const items = Object.entries(smialfile.mcp ?? {}).map(
    ([name, config]): Item => ({ kind: "json", file, path: ["mcpServers", name], value: server(name, config, losses) }),
  );
  return { items, losses };
}

export const antigravity: Adapter = (smialfile, scope, env) => {
  const servers = mcp(smialfile, scope, env);
  return {
    items: [...instructions(smialfile, scope, env), ...skills(smialfile, scope, env), ...servers.items],
    losses: servers.losses,
  };
};
