import { lstat, readdir, readFile, readlink } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { adapters } from "../adapters";
import { type Hook, type HookEvent, onError, type ToolAction } from "../hooks/tools";
import { stableStringify } from "../items";
import type { Env, Scope } from "../paths";
import { HOOK_EVENTS, permissionRule, type McpServer, type Target } from "../smialfile/schema";

export type Lists = { allow: string[]; ask: string[]; deny: string[] };
export type Json = Record<string, any>;
export type Imported = {
  target: Target;
  instructions?: string;
  skills: string[];
  mcp: Record<string, McpServer>;
  hooks: Hook[];
  permissions: Lists;
  native: Json;
  secrets: Record<string, string>;
  secretNames: string[];
  warnings: string[];
};

export const LISTS = ["allow", "ask", "deny"] as const;

export const emptyImport = (target: Target): Imported => ({
  target,
  skills: [],
  mcp: {},
  hooks: [],
  permissions: { allow: [], ask: [], deny: [] },
  native: {},
  secrets: {},
  secretNames: [],
  warnings: [],
});

export const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);

export async function readJsonFile(file: string | undefined, warnings: string[]): Promise<Json> {
  const text = file && (await readFile(file, "utf8").catch(() => undefined));
  if (!text?.trim()) return {};
  try {
    const value = JSON.parse(text);
    return isObject(value) ? value : {};
  } catch {
    warnings.push(`${file}: invalid JSON; skipped`);
    return {};
  }
}

export function setNative(native: Json, path: string[], value: unknown): void {
  const parent = path.slice(0, -1).reduce<Json>((node, key) => (node[key] ??= {}), native);
  parent[path.at(-1)!] = value;
}

export function pushNative(native: Json, path: string[], value: unknown): void {
  const parent = path.slice(0, -1).reduce<Json>((node, key) => (node[key] ??= {}), native);
  (parent[path.at(-1)!] ??= []).push(value);
}

export async function linkTarget(path: string): Promise<string | undefined> {
  const stat = await lstat(path).catch(() => undefined);
  if (!stat) return undefined;
  return stat.isSymbolicLink() ? resolve(dirname(path), await readlink(path)) : path;
}

export async function findSkills(dirs: string[]): Promise<string[]> {
  const found = new Map<string, string>();
  for (const dir of dirs) {
    for (const name of (await readdir(dir).catch(() => [])).sort()) {
      const source = await linkTarget(join(dir, name));
      const hasSkill = source && (await lstat(join(source, "SKILL.md")).then(() => true, () => false));
      if (hasSkill && !found.has(name)) found.set(name, source);
    }
  }
  return [...found.values()];
}

export async function findRules(dir: string, imported: Imported): Promise<void> {
  for (const entry of (await readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isFile() && /^[\w.-]+\.md$/.test(entry.name)) setNative(imported.native, ["rules", entry.name], await readFile(join(dir, entry.name), "utf8"));
    else imported.warnings.push(`${join(dir, entry.name)}: only .md files directly in the rules folder are imported; skipped`);
  }
}

const REFERENCE = /\$\{([^}]*)\}/g;
const STRICT = /^[A-Z_][A-Z0-9_]*$/;
const SENSITIVE = /token|key|secret|password|passwd|credential|auth/i;
const FLAG = /^--?[\w-]*(?:token|key|secret|password|passwd|credential|auth)[\w-]*(?:=(.+))?$/i;
const IN_URL = /\/\/[^/@\s]+:[^/@\s]+@|[?&][\w-]*(?:token|key|secret|password)[\w-]*=(?!\$\{)/i;
const isCredential = (key: string, value: string) =>
  SENSITIVE.test(key) && !!value && !value.includes("${") && !/^(true|false)$/i.test(value) && !(/tokens$/i.test(key) && /^\d+$/.test(value));
const snake = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "_$1");

function moveToEnv(label: string, owner: string, field: "env" | "headers", key: string, value: string, imported: Imported): string {
  const [, scheme = "", secret = value] = field === "headers" ? (/^(Bearer |Basic |Token )?(.*)$/i.exec(value) ?? []) : [];
  const own = snake(`${owner}_${field === "headers" && /^authorization$/i.test(key) ? "token" : key}`);
  const taken = imported.secrets[key] !== undefined && imported.secrets[key] !== secret;
  const name = field === "env" && STRICT.test(key) && !taken ? key : own;
  imported.secrets[name] = secret;
  imported.secretNames.push(name);
  imported.warnings.push(`${label}: the value was moved to .env as ${name}`);
  return `${scheme}\${${name}}`;
}

function extract(server: string, field: "env" | "headers", values: unknown, imported: Imported): Record<string, string> | undefined | null {
  if (values === undefined) return undefined;
  if (!isObject(values) || Object.values(values).some((value) => typeof value !== "string")) return null;
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(values as Record<string, string>)) {
    const references = [...value.matchAll(REFERENCE)].map((match) => match[1]!);
    if (references.some((name) => !STRICT.test(name))) return null;
    imported.secretNames.push(...references);
    result[key] = isCredential(key, value) ? moveToEnv(`mcp.${server}.${field}.${key}`, server, field, key, value, imported) : value;
  }
  return result;
}

// Native blocks are copied without translation, so their credentials are moved out before they reach the Smialfile.
export function nativeServerWithoutCredentials(server: string, raw: unknown, target: Target, imported: Imported): unknown {
  if (!isObject(raw)) return raw;
  const result: Json = { ...raw };
  for (const field of ["env", "headers"] as const) {
    if (!isObject(raw[field])) continue;
    result[field] = Object.fromEntries(
      Object.entries(raw[field]).flatMap(([key, value]): [string, unknown][] => {
        if (typeof value !== "string" || !isCredential(key, value)) return [[key, value]];
        const reference = moveToEnv(`mcp.${server}.${field}.${key}`, server, field, key, value, imported);
        if (target === "claude-code") return [[key, reference]];
        imported.warnings.push(`mcp.${server}.${field}.${key}: omitted, because Antigravity does not expand \${VAR}`);
        return [];
      }),
    );
  }
  return result;
}

export function settingsEnvWithoutCredentials(values: Json, imported: Imported): Json {
  return Object.fromEntries(
    Object.entries(values).filter(([key, value]) => {
      if (typeof value !== "string" || !isCredential(key, value)) return true;
      moveToEnv(`settings.env.${key}`, "settings", "env", key, value, imported);
      return false;
    }),
  );
}

function warnInlineCredentials(server: string, raw: Json, imported: Imported): void {
  const args: unknown[] = Array.isArray(raw.args) ? raw.args : [];
  args.forEach((arg, index) => {
    const flag = typeof arg === "string" ? FLAG.exec(arg) : null;
    const next = args[index + 1];
    const value = flag?.[1] ?? (typeof next === "string" && !next.startsWith("-") ? next : undefined);
    if (flag && value && !value.includes("${")) imported.warnings.push(`mcp.${server}.args[${index}]: looks like a credential and was copied as it is; move it to env`);
  });
  const url = raw.url ?? raw.serverUrl;
  if (typeof url === "string" && IN_URL.test(url)) imported.warnings.push(`mcp.${server}.url: looks like it has a credential and was copied as it is; move it to headers`);
}

export function importServer(name: string, raw: unknown, urlKey: "url" | "serverUrl", allowed: string[], imported: Imported): boolean {
  if (!isObject(raw)) return false;
  warnInlineCredentials(name, raw, imported);
  if (Object.keys(raw).some((key) => !allowed.includes(key))) return false;
  const strings = (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === "string");
  const remote = typeof raw[urlKey] === "string";
  if (remote === (typeof raw.command === "string") || (raw.args !== undefined && !strings(raw.args))) return false;
  const before = { secrets: { ...imported.secrets }, names: [...imported.secretNames], warnings: [...imported.warnings] };
  const env = extract(name, "env", raw.env, imported);
  const headers = extract(name, "headers", raw.headers, imported);
  if (env === null || headers === null || (remote && (raw.env ?? raw.args ?? raw.cwd) !== undefined) || (!remote && raw.headers !== undefined)) {
    Object.assign(imported, { secrets: before.secrets, secretNames: before.names, warnings: before.warnings });
    return false;
  }
  imported.mcp[name] = remote
    ? { url: raw[urlKey], ...(headers && { headers }) }
    : { command: raw.command, ...(raw.args && { args: raw.args }), ...(env && { env }), ...(typeof raw.cwd === "string" && { cwd: raw.cwd }) };
  return true;
}

export function importRules(lists: Json, reverse: (rule: string) => string | undefined, forward: (rule: string, list: (typeof LISTS)[number]) => string[], imported: Imported, nativePath: string[]): void {
  for (const list of LISTS) {
    const rules: unknown[] = Array.isArray(lists[list]) ? lists[list] : [];
    const present = new Set(rules);
    const consumed = new Set<unknown>();
    for (const rule of rules) {
      if (consumed.has(rule)) continue;
      const canonical = typeof rule === "string" ? reverse(rule) : undefined;
      const generated = canonical && permissionRule.safeParse(canonical).success ? forward(canonical, list) : [];
      if (canonical && generated.includes(rule as string) && generated.every((item) => present.has(item))) {
        generated.forEach((item) => consumed.add(item));
        if (!imported.permissions[list].includes(canonical)) imported.permissions[list].push(canonical);
      } else pushNative(imported.native, [...nativePath, list], rule);
    }
  }
  for (const [key, value] of Object.entries(lists)) if (!LISTS.includes(key as never)) setNative(imported.native, [...nativePath, key], value);
}

const SHIM = /^smial hook (claude-code|antigravity) (\w+)((?: --[\w-]+ \S+)*) -- '(.*)'$/;

function parseShim(command: unknown, target: Target, base: string): Hook | undefined {
  const [, agent, event, flags = "", quoted = ""] = typeof command === "string" ? (SHIM.exec(command) ?? []) : [];
  if (agent !== target || !HOOK_EVENTS.includes(event as HookEvent)) return undefined;
  const options = Object.fromEntries([...flags.matchAll(/ --([\w-]+) (\S+)/g)].map((match) => [match[1]!, match[2]!]));
  const [first = "", ...rest] = quoted.replaceAll(`'\\''`, "'").split(" ");
  const run = [first.startsWith("./") || first.startsWith("../") ? resolve(base, first) : first, ...rest].join(" ");
  const hook: Hook = { event: event as HookEvent, ...(options.match && { match: options.match.split(",") as ToolAction[] }), run };
  if (options.timeout && Number(options.timeout) !== 30) hook.timeout = Number(options.timeout);
  if (options["on-error"] && options["on-error"] !== onError(hook)) hook.on_error = options["on-error"] as "allow" | "deny";
  return hook;
}

export function importHook(entry: unknown, command: unknown, target: Target, scope: Scope, env: Env, imported: Imported): boolean {
  const hook = parseShim(command, target, env.project);
  const first = hook?.run.split(" ")[0] ?? "";
  if (!hook || (first.includes("/") && !isAbsolute(first))) return false;
  const generated = adapters[target]({ version: 1, targets: [target], hooks: [hook] }, scope, env).items;
  if (generated.length !== 1 || stableStringify(generated[0]!.value) !== stableStringify(entry)) return false;
  if (!imported.hooks.some((other) => stableStringify(other) === stableStringify(hook))) imported.hooks.push(hook);
  return true;
}
