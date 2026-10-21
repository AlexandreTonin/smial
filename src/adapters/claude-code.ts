import { dirname, relative, sep } from "node:path";
import type { Item } from "../items";
import { claudeCodePaths, type Env, type Scope } from "../paths";
import type { Smialfile } from "../smialfile/schema";
import type { Adapter } from ".";

function isInside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return !rel.startsWith("..") && !rel.startsWith(sep);
}

export function importPath(target: string, from: string, scope: Scope, env: Env): string {
  if (scope === "project" && isInside(target, env.project)) return relative(dirname(from), target);
  if (scope === "user" && isInside(target, env.home)) return `~/${relative(env.home, target)}`;
  return target;
}

function instructions(smialfile: Smialfile, scope: Scope, env: Env): Item[] {
  if (!smialfile.instructions) return [];
  const file = claudeCodePaths(scope, env).instructions;
  return [{ kind: "block", file, value: `@${importPath(smialfile.instructions, file, scope, env)}` }];
}

export const claudeCode: Adapter = (smialfile, scope, env) => ({
  items: [...instructions(smialfile, scope, env)],
  losses: [],
});
