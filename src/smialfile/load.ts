import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, resolve } from "node:path";
import { parseDocument } from "yaml";
import type { z } from "zod";
import { shellWord } from "../shell";
import { SmialfileError } from "./errors";
import { keysAt } from "./keys";
import { smialfileSchema, type McpServer, type Smialfile } from "./schema";
import { suggest } from "./suggest";

export function formatPath(path: PropertyKey[]): string {
  return path.reduce<string>((text, key) => (typeof key === "number" ? `${text}[${key}]` : text ? `${text}.${String(key)}` : String(key)), "");
}

function describe(file: string, issue: z.core.$ZodIssue): string[] {
  if (issue.code === "unrecognized_keys") {
    const known = keysAt(smialfileSchema, issue.path);
    return issue.keys.map((key) => {
      const field = formatPath([...issue.path, key]);
      const hint = suggest(key, known);
      return `${file}: unknown field \`${field}\`${hint ? `; did you mean \`${formatPath([...issue.path, hint])}\`?` : ""}`;
    });
  }
  return [`${file}: ${formatPath(issue.path) || "(root)"}: ${issue.message}`];
}

export function expandHome(path: string, home = homedir()): string {
  return path === "~" ? home : path.startsWith("~/") ? resolve(home, path.slice(2)) : path;
}

function resolvePath(path: string, base: string, home: string): string {
  const expanded = expandHome(path, home);
  return isAbsolute(expanded) ? expanded : resolve(base, expanded);
}

const isRelative = (value: string) => value.startsWith("./") || value.startsWith("../");

function resolveServer(server: McpServer, at: (path: string) => string): McpServer {
  const relativeAt = (value: string) => (isRelative(value) ? at(value) : value);
  return {
    ...server,
    ...(server.command && { command: relativeAt(server.command) }),
    ...(server.args && { args: server.args.map(relativeAt) }),
    ...(server.cwd && { cwd: at(server.cwd) }),
  };
}

function resolveRun(run: string, at: (path: string) => string): string {
  const [first, ...rest] = run.split(" ");
  return isRelative(first!) ? [shellWord(at(first!)), ...rest].join(" ") : run;
}

function resolvePaths(file: Smialfile, base: string, home: string): Smialfile {
  const at = (path: string) => resolvePath(path, base, home);
  return {
    ...file,
    ...(file.from && { from: typeof file.from === "string" ? { path: at(file.from) } : { ...file.from, path: at(file.from.path) } }),
    ...(file.instructions && { instructions: at(file.instructions) }),
    ...(file.skills && { skills: file.skills.map(at) }),
    ...(file.hooks && { hooks: file.hooks.map((hook) => ({ ...hook, run: resolveRun(hook.run, at) })) }),
    ...(file.mcp && { mcp: Object.fromEntries(Object.entries(file.mcp).map(([name, server]) => [name, resolveServer(server, at)])) }),
    ...(file.native && {
      native: Object.fromEntries(Object.entries(file.native).map(([target, block]) => [target, block?.instructions ? { ...block, instructions: at(block.instructions) } : block])),
    }),
  };
}

export function parseSmialfile(text: string, file: string, home = homedir()): Smialfile {
  const document = parseDocument(text);
  if (document.errors.length) throw new SmialfileError(document.errors.map((error) => `${file}: ${error.message}`));
  const result = smialfileSchema.safeParse(document.toJS() ?? {});
  if (!result.success) throw new SmialfileError(result.error.issues.flatMap((issue) => describe(file, issue)));
  return resolvePaths(result.data, dirname(file), home);
}

export async function loadSmialfile(file: string, home = homedir()): Promise<Smialfile> {
  const text = await readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    throw new SmialfileError([`${file}: ${error.code === "ENOENT" ? "file not found" : error.message}`]);
  });
  return parseSmialfile(text, file, home);
}
