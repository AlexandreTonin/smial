import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Env } from "./paths";

export type SecretSource = "environment" | ".env" | "~/.smial/.env";
export type Secret = { name: string; value?: string; source?: SecretSource };

export function parseEnv(text: string): Record<string, string> {
  const entries = text.split("\n").flatMap((line): [string, string][] => {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match) return [];
    const value = match[2]!;
    const quoted = /^(["'])(.*)\1$/.exec(value);
    return [[match[1]!, quoted ? quoted[2]! : value.replace(/\s+#.*$/, "")]];
  });
  return Object.fromEntries(entries);
}

const readEnv = (file: string) => readFile(file, "utf8").then(parseEnv, () => ({}) as Record<string, string>);

export async function resolveSecrets(names: string[], env: Env, environment: NodeJS.ProcessEnv = process.env): Promise<Secret[]> {
  const project = await readEnv(join(env.project, ".env"));
  const user = await readEnv(join(env.home, ".smial", ".env"));
  return names.map((name): Secret => {
    const current = environment[name];
    if (current !== undefined && current !== project[name]) return { name, value: current, source: "environment" };
    if (project[name] !== undefined) return { name, value: project[name], source: ".env" };
    if (user[name] !== undefined) return { name, value: user[name], source: "~/.smial/.env" };
    return { name };
  });
}

export function secretValues(secrets: Secret[]): Record<string, string> {
  return Object.fromEntries(secrets.flatMap(({ name, value }) => (value === undefined ? [] : [[name, value]])));
}

export const expandSecrets = (text: string, values: Record<string, string>) =>
  text.replace(/\$\{([A-Za-z_]\w*)(?::-([^}]*))?\}/g, (_, name: string, fallback = "") => values[name] ?? fallback);
