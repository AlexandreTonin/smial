import { spawn } from "node:child_process";
import type { Target } from "../smialfile/schema";
import { actionOf, isToolEvent, type HookEvent, type ToolAction } from "./tools";

export type Decision = "pass" | "approve" | "ask" | "deny";
export type ShimOptions = { match?: ToolAction[]; timeout: number; onError: "allow" | "deny" };
type Output = { decision: Decision; reason?: string };
type Raw = Record<string, any>;

const DECISIONS: Decision[] = ["pass", "approve", "ask", "deny"];

export function toCanonical(target: Target, event: HookEvent, raw: Raw, env: NodeJS.ProcessEnv = process.env) {
  const claude = target === "claude-code";
  const name: string | undefined = claude ? raw.tool_name : raw.toolCall?.name;
  const input: Raw = (claude ? raw.tool_input : raw.toolCall?.args) ?? {};
  const tool = isToolEvent(event) && {
    action: (name && actionOf(target, name)) ?? "other",
    name: name ?? null,
    command: (claude ? input.command : input.CommandLine) ?? null,
    path: (claude ? (input.file_path ?? input.path) : (input.AbsolutePath ?? input.TargetFile)) ?? null,
    ...(claude && event === "post_tool" && { output: raw.tool_response ?? null }),
  };
  return {
    version: 1,
    event,
    harness: target,
    session_id: (claude ? raw.session_id : raw.conversationId) ?? null,
    project_dir: (claude ? (env.CLAUDE_PROJECT_DIR ?? raw.cwd) : raw.workspacePaths?.[0]) ?? process.cwd(),
    ...(tool && { tool }),
    raw,
  };
}

const AGY_DECISIONS: Record<Decision, string> = { pass: "allow", approve: "auto_approve", ask: "ask", deny: "deny" };

export function toNative(target: Target, event: HookEvent, { decision, reason }: Output): Raw {
  const why = reason === undefined ? {} : { reason };
  if (target === "claude-code") {
    if (event === "pre_tool" && decision !== "pass") {
      const permissionDecision = decision === "approve" ? "allow" : decision;
      return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision, ...(reason !== undefined && { permissionDecisionReason: reason }) } };
    }
    return event === "stop" && decision === "deny" ? { decision: "block", ...why } : {};
  }
  if (event === "pre_tool") return { decision: AGY_DECISIONS[decision], ...why };
  if (event === "stop") return decision === "deny" ? { decision: "continue", ...why } : { decision: "stop" };
  return {};
}

type Execution = { code: number | null; stdout: string; failure?: string };

function execute(run: string, cwd: string, input: string, seconds: number): Promise<Execution> {
  return new Promise((resolve) => {
    const child = spawn("sh", ["-c", run], { cwd, detached: true, stdio: ["pipe", "pipe", "inherit"] });
    let stdout = "";
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {}
      resolve({ code: null, stdout, failure: `timed out after ${seconds}s` });
    }, seconds * 1000);
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("error", (error) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, failure: error.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, ...(code !== 0 && { failure: `exited with code ${code}` }) });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

function parse(stdout: string): Output | undefined {
  const text = stdout.trim();
  if (!text) return { decision: "pass" };
  try {
    const output = JSON.parse(text);
    if (!output || typeof output !== "object" || (output.decision !== undefined && !DECISIONS.includes(output.decision))) return undefined;
    return { decision: output.decision ?? "pass", ...(typeof output.reason === "string" && { reason: output.reason }) };
  } catch {
    return undefined;
  }
}

const canDecide = (event: HookEvent, decision: Decision) => (event === "pre_tool" ? true : event === "stop" && decision === "deny");

export async function runHook(target: Target, event: HookEvent, run: string, options: ShimOptions, stdin: string): Promise<Raw> {
  const failed = (failure: string): Output => ({
    decision: options.onError === "deny" ? "deny" : "pass",
    reason: `smial: hook \`${run}\` ${failure}`,
  });
  let output: Output;
  try {
    const canonical = toCanonical(target, event, stdin.trim() ? JSON.parse(stdin) : {});
    if (canonical.tool && options.match && !options.match.includes(canonical.tool.action as ToolAction)) return toNative(target, event, { decision: "pass" });
    const result = await execute(run, canonical.project_dir, JSON.stringify(canonical), options.timeout);
    output = result.failure ? failed(result.failure) : (parse(result.stdout) ?? failed("wrote invalid output"));
  } catch (error) {
    output = failed(error instanceof Error ? error.message : String(error));
  }
  return toNative(target, event, canDecide(event, output.decision) ? output : { decision: "pass" });
}
