import { sep } from "node:path";
import { shellQuote } from "../shell";
import type { Smialfile, Target } from "../smialfile/schema";

export type Hook = NonNullable<Smialfile["hooks"]>[number];
export type HookEvent = Hook["event"];
export type ToolAction = Exclude<NonNullable<Hook["match"]>[number], "*">;

export const NATIVE_EVENTS: Record<HookEvent, string> = {
  session_start: "SessionStart",
  pre_tool: "PreToolUse",
  post_tool: "PostToolUse",
  stop: "Stop",
};

export const TOOL_NAMES: Record<Target, Record<ToolAction, string[]>> = {
  "claude-code": {
    shell: ["Bash"],
    read: ["Read"],
    write: ["Write"],
    edit: ["Edit"],
    search: ["Grep", "Glob"],
    web: ["WebFetch", "WebSearch"],
    mcp: ["mcp__.*"],
  },
  antigravity: {
    shell: ["run_command"],
    read: ["view_file"],
    write: ["write_to_file"],
    edit: ["replace_file_content", "multi_replace_file_content"],
    search: ["grep_search", "find_by_name", "list_dir"],
    web: ["read_url_content", "search_web"],
    mcp: [],
  },
};

export function actionOf(target: Target, name: string): ToolAction | undefined {
  const names = TOOL_NAMES[target];
  if (target === "claude-code" && name.startsWith("mcp__")) return "mcp";
  return (Object.keys(names) as ToolAction[]).find((action) => names[action].includes(name));
}

export const isToolEvent = (event: HookEvent) => event === "pre_tool" || event === "post_tool";

export function onError(hook: Hook): "allow" | "deny" {
  return hook.on_error ?? (hook.event === "pre_tool" ? "deny" : "allow");
}

function portableRun(run: string, project: string | undefined): string {
  const prefix = `${project}${sep}`;
  return project && run.startsWith(prefix) ? `./${run.slice(prefix.length)}` : run;
}

export function hookCommand(target: Target, hook: Hook, match: ToolAction[] | undefined, project?: string): string {
  const options = [
    ...(match ? ["--match", match.join(",")] : []),
    "--timeout",
    String(hook.timeout ?? 30),
    "--on-error",
    onError(hook),
  ];
  return ["smial", "hook", target, hook.event, ...options, "--", shellQuote(portableRun(hook.run, project))].join(" ");
}

export const agentTimeout = (hook: Hook) => Math.ceil(hook.timeout ?? 30) + 5;

export function matchOf(hook: Hook): ToolAction[] | undefined {
  return hook.match && !hook.match.includes("*") ? (hook.match as ToolAction[]) : undefined;
}
