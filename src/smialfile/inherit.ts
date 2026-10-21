import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { SmialfileError } from "./errors";
import { loadSmialfile } from "./load";
import type { Smialfile } from "./schema";
import { validateFinal, validateSkills } from "./validate";

export type Resolved = { smialfile: Smialfile; warnings: string[] };

function union<T>(parent: T[] | undefined, child: T[] | undefined): T[] | undefined {
  if (!parent && !child) return undefined;
  const seen = new Set<string>();
  return [...(parent ?? []), ...(child ?? [])].filter((item) => {
    const key = JSON.stringify(item);
    return !seen.has(key) && Boolean(seen.add(key));
  });
}

function byKey<T extends object>(parent: T | undefined, child: T | undefined): T | undefined {
  return parent || child ? { ...parent, ...child } as T : undefined;
}

function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

type Nested = Record<string, Record<string, Record<string, unknown> | undefined> | undefined>;

function mergeNative(parent: Smialfile["native"], child: Smialfile["native"]): Smialfile["native"] {
  const [p, c] = [parent as Nested | undefined, child as Nested | undefined];
  if (!p && !c) return undefined;
  const agents = new Set([...Object.keys(p ?? {}), ...Object.keys(c ?? {})]);
  return Object.fromEntries(
    [...agents].map((agent) => {
      const keys = new Set([...Object.keys(p?.[agent] ?? {}), ...Object.keys(c?.[agent] ?? {})]);
      return [agent, Object.fromEntries([...keys].map((key) => [key, byKey(p?.[agent]?.[key], c?.[agent]?.[key])]))];
    }),
  );
}

export function merge(parent: Smialfile, child: Smialfile): Smialfile {
  const permissions =
    parent.permissions || child.permissions
      ? defined({
          allow: union(parent.permissions?.allow, child.permissions?.allow),
          ask: union(parent.permissions?.ask, child.permissions?.ask),
          deny: union(parent.permissions?.deny, child.permissions?.deny),
        })
      : undefined;
  return defined({
    version: child.version,
    targets: child.targets ?? parent.targets,
    instructions: child.instructions ?? parent.instructions,
    skills: union(parent.skills, child.skills),
    secrets: union(parent.secrets, child.secrets),
    requires: byKey(parent.requires, child.requires),
    mcp: byKey(parent.mcp, child.mcp),
    hooks: union(parent.hooks, child.hooks),
    permissions,
    native: mergeNative(parent.native, child.native),
  });
}

const exists = (path: string) => access(path).then(() => true, () => false);

async function resolveMerged(file: string, home = homedir()): Promise<Resolved> {
  const { from, ...child } = await loadSmialfile(file, home);
  if (!from) return { smialfile: validateFinal(child, file), warnings: [] };
  const base = typeof from === "string" ? { path: from } : from;
  if (!(await exists(base.path))) {
    if (!base.optional) throw new SmialfileError([`${file}: from: ${base.path} not found`]);
    return { smialfile: validateFinal(child, file), warnings: [`${file}: from: ${base.path} not found; continuing without inheritance`] };
  }
  const parent = await loadSmialfile(base.path, home);
  if (parent.from) throw new SmialfileError([`${base.path}: from: chained inheritance is not supported (only one level)`]);
  return { smialfile: validateFinal(merge(parent, child), file), warnings: [] };
}

export async function resolveSmialfile(file: string, home = homedir()): Promise<Resolved> {
  const resolved = await resolveMerged(file, home);
  await validateSkills(resolved.smialfile, file);
  return resolved;
}
