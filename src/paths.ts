import { createHash } from "node:crypto";
import { access } from "node:fs/promises";
import { join } from "node:path";

export const SCOPES = ["user", "project"] as const;
export type Scope = (typeof SCOPES)[number];
export type Env = { home: string; project: string };

export function smialfilePath(scope: Scope, env: Env): string {
  return scope === "user" ? join(env.home, ".smial", "Smialfile") : join(env.project, "Smialfile");
}

export function manifestPath(scope: Scope, env: Env): string {
  const name = scope === "user" ? "user" : createHash("sha256").update(env.project).digest("hex").slice(0, 16);
  return join(env.home, ".smial", "state", `${name}.json`);
}

export function claudeCodePaths(scope: Scope, env: Env) {
  const base = scope === "user" ? join(env.home, ".claude") : join(env.project, ".claude");
  return {
    instructions: scope === "user" ? join(base, "CLAUDE.md") : join(env.project, "CLAUDE.md"),
    skills: join(base, "skills"),
    mcp: scope === "user" ? join(env.home, ".claude.json") : join(env.project, ".mcp.json"),
    settings: join(base, "settings.json"),
    rules: join(base, "rules"),
  };
}

export function antigravityPaths(scope: Scope, env: Env) {
  const config = join(env.home, ".gemini", "config");
  const cli = join(env.home, ".gemini", "antigravity-cli");
  const base = scope === "user" ? config : join(env.project, ".agents");
  return {
    instructions: scope === "user" ? join(config, "AGENTS.md") : join(env.project, "AGENTS.md"),
    skills: scope === "user" ? [join(config, "skills"), join(cli, "skills")] : [join(base, "skills")],
    mcp: join(base, "mcp_config.json"),
    hooks: join(base, "hooks.json"),
    settings: scope === "user" ? join(cli, "settings.json") : undefined,
    rules: join(base, "rules"),
  };
}

const exists =(path: string) => access(path).then(() => true, () => false);

export async function selectScopes(requested: Scope | undefined, env: Env): Promise<Scope[]> {
  if (requested) return [requested];
  const found = await Promise.all(SCOPES.map(async (scope) => ((await exists(smialfilePath(scope, env))) ? scope : undefined)));
  return found.filter((scope): scope is Scope => scope !== undefined);
}
