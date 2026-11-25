import { isObject, type Json } from "../import/shared";
import { expandSecrets } from "../secrets";
import type { McpServer, Smialfile, Target } from "../smialfile/schema";
import { firstWord, notExecutable } from "./hooks";
import { checkMcp } from "./mcp";
import type { Check, Context } from "./types";

type Handler = { type?: string; command?: string; args?: unknown };

function handlersIn(value: unknown): Handler[] {
  if (Array.isArray(value)) return value.flatMap(handlersIn);
  if (!isObject(value)) return [];
  return typeof value.type === "string" || typeof value.command === "string" ? [value] : Object.values(value).flatMap(handlersIn);
}

// Native hooks have no dry run, so only the program is looked up.
async function checkHandler(target: Target, { type, command, args }: Handler, context: Context): Promise<Check> {
  const check = (status: Check["status"], detail: string): Check => ({ group: "hooks", name: `native ${target}: ${command ?? type}`, status, detail });
  if (typeof command !== "string") return check("warn", `${type} hooks are not checked`);
  const line = command.replace(/\$(?:CLAUDE_PROJECT_DIR\b|\{CLAUDE_PROJECT_DIR\})/g, context.env.project);
  const program = Array.isArray(args) ? line : firstWord(line);
  if (/[$=`(]/.test(program)) return check("warn", "the program cannot be found without running the command; not checked");
  const missing = await notExecutable(program, context);
  return missing ? check("fail", missing) : check("ok", "program found; native hooks are not executed");
}

function serverOf(target: Target, raw: Json, values: Record<string, string>): McpServer | undefined {
  const { type, command, args, env, cwd, headers } = raw;
  const url = raw.url ?? raw.serverUrl;
  const expand = (text: unknown) => (target === "claude-code" ? expandSecrets(String(text), values) : String(text));
  const expandAll = (map: unknown) => (isObject(map) ? Object.fromEntries(Object.entries(map).map(([key, value]) => [key, expand(value)])) : undefined);
  if (typeof command === "string" && (type ?? "stdio") === "stdio") {
    return { command: expand(command), args: Array.isArray(args) ? args.map(expand) : undefined, env: expandAll(env), ...(typeof cwd === "string" && { cwd }) };
  }
  if (typeof url === "string" && ["http", "streamable-http"].includes(type ?? "http")) return { url: expand(url), headers: expandAll(headers) };
  return undefined;
}

async function checkServer(target: Target, name: string, raw: unknown, context: Context): Promise<Check> {
  const values = { ...(context.environment as Record<string, string>), ...context.secrets };
  const server = isObject(raw) ? serverOf(target, raw, values) : undefined;
  const label = `native ${target}: ${name}`;
  if (!server) return { group: "mcp", name: label, status: "warn", detail: "this kind of server is not checked" };
  return checkMcp(label, server, context);
}

export async function checkNative(smialfile: Smialfile, targets: Target[], context: Context): Promise<Check[]> {
  const checks = targets.flatMap((target) => {
    const block = (smialfile.native?.[target] ?? {}) as Record<string, Json | undefined>;
    const servers = block.mcp?.mcpServers;
    const hooks = target === "claude-code" ? block.settings?.hooks : block.hooks;
    return [
      ...Object.entries(isObject(servers) ? servers : {}).map(([name, raw]) => checkServer(target, name, raw, context)),
      ...handlersIn(hooks).map((handler) => checkHandler(target, handler, context)),
    ];
  });
  return Promise.all(checks);
}
