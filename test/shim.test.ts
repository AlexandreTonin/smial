import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { runHook, toCanonical, toNative, type Decision, type ShimOptions } from "../src/hooks/shim";
import type { HookEvent } from "../src/hooks/tools";
import type { Target } from "../src/smialfile/schema";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

delete process.env.CLAUDE_PROJECT_DIR;

const PAYLOADS: Record<Target, string> = { "claude-code": "claude", antigravity: "agy" };
const NATIVE: Record<HookEvent, string> = { session_start: "SessionStart", pre_tool: "PreToolUse", post_tool: "PostToolUse", stop: "Stop" };

async function payload(target: Target, event: HookEvent, project?: string): Promise<Record<string, any>> {
  const raw = JSON.parse(await readFile(join(import.meta.dir, "fixtures", "hooks", `${PAYLOADS[target]}-${NATIVE[event]}.json`), "utf8"));
  if (project) target === "claude-code" ? (raw.cwd = project) : (raw.workspacePaths = [project]);
  return raw;
}

const options = (overrides: Partial<ShimOptions> = {}): ShimOptions => ({ timeout: 5, onError: "deny", ...overrides });

async function hook(target: Target, event: HookEvent, run: string, overrides: Partial<ShimOptions> = {}, edit?: (raw: Record<string, any>) => void) {
  const raw = await payload(target, event, env.project);
  edit?.(raw);
  return runHook(target, event, run, options(overrides), JSON.stringify(raw));
}

describe("H15 canonical input", () => {
  test("Claude Code PreToolUse becomes the canonical input with the raw payload", async () => {
    const raw = await payload("claude-code", "pre_tool");
    expect(toCanonical("claude-code", "pre_tool", raw, {})).toEqual({
      version: 1,
      event: "pre_tool",
      harness: "claude-code",
      session_id: "fdb95e12-4628-4381-97ec-6d65323ff934",
      project_dir: "<spike>/ws-claude",
      tool: { action: "shell", name: "Bash", command: "touch <spike>/ws-claude/marker-A", path: null },
      raw,
    });
  });

  test("Antigravity PreToolUse becomes the same canonical input", async () => {
    const raw = await payload("antigravity", "pre_tool");
    expect(toCanonical("antigravity", "pre_tool", raw, {})).toEqual({
      version: 1,
      event: "pre_tool",
      harness: "antigravity",
      session_id: "bdf26b97-3923-46a3-be72-009ddfea70ce",
      project_dir: "<spike>/ws-agy",
      tool: { action: "shell", name: "run_command", command: "touch <spike>/ws-agy/marker-A", path: null },
      raw,
    });
  });

  test("tool output exists only in Claude Code post_tool", async () => {
    expect(toCanonical("claude-code", "post_tool", await payload("claude-code", "post_tool"), {}).tool).toHaveProperty("output.stdout", "");
    expect(toCanonical("antigravity", "post_tool", await payload("antigravity", "post_tool"), {}).tool).not.toHaveProperty("output");
  });

  test.each(["session_start", "stop"] as HookEvent[])("%s has no tool in either agent", async (event) => {
    expect(toCanonical("claude-code", event, await payload("claude-code", event), {})).not.toHaveProperty("tool");
    expect(toCanonical("antigravity", event, await payload("antigravity", event), {})).not.toHaveProperty("tool");
  });

  test("CLAUDE_PROJECT_DIR wins over cwd", async () => {
    expect(toCanonical("claude-code", "stop", await payload("claude-code", "stop"), { CLAUDE_PROJECT_DIR: "/p" }).project_dir).toBe("/p");
  });
});

describe("H15 canonical decision to native response", () => {
  test.each<[Target, HookEvent, Decision, object]>([
    ["claude-code", "pre_tool", "pass", {}],
    ["claude-code", "pre_tool", "approve", { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "r" } }],
    ["claude-code", "pre_tool", "ask", { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: "r" } }],
    ["claude-code", "pre_tool", "deny", { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "r" } }],
    ["claude-code", "stop", "pass", {}],
    ["claude-code", "stop", "deny", { decision: "block", reason: "r" }],
    ["antigravity", "pre_tool", "pass", { decision: "allow", reason: "r" }],
    ["antigravity", "pre_tool", "approve", { decision: "auto_approve", reason: "r" }],
    ["antigravity", "pre_tool", "ask", { decision: "ask", reason: "r" }],
    ["antigravity", "pre_tool", "deny", { decision: "deny", reason: "r" }],
    ["antigravity", "stop", "pass", { decision: "stop" }],
    ["antigravity", "stop", "deny", { decision: "continue", reason: "r" }],
  ])("%s %s %s", (target, event, decision, expected) => {
    expect(toNative(target, event, { decision, reason: "r" })).toEqual(expected);
  });
});

describe("H15 running the script", () => {
  const deny = `echo '{"decision":"deny","reason":"no"}'`;

  test("the script decision reaches each agent in its own format", async () => {
    expect(await hook("claude-code", "pre_tool", deny)).toEqual({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: "no" },
    });
    expect(await hook("antigravity", "pre_tool", deny)).toEqual({ decision: "deny", reason: "no" });
  });

  test("empty output means pass", async () => {
    expect(await hook("claude-code", "pre_tool", "true")).toEqual({});
    expect(await hook("antigravity", "pre_tool", "true")).toEqual({ decision: "allow" });
  });

  test.each([
    ["exit 1", "exited with code 1"],
    ["echo not json", "wrote invalid output"],
    [`echo '{"decision":"maybe"}'`, "wrote invalid output"],
  ])("failure `%s` applies on_error the same way in both agents", async (run, failure) => {
    const reason = `smial: hook \`${run}\` ${failure}`;
    expect(await hook("claude-code", "pre_tool", run)).toEqual({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
    });
    expect(await hook("antigravity", "pre_tool", run)).toEqual({ decision: "deny", reason });
    expect(await hook("claude-code", "pre_tool", run, { onError: "allow" })).toEqual({});
    expect(await hook("antigravity", "pre_tool", run, { onError: "allow" })).toEqual({ decision: "allow", reason });
  });

  test("a script that passes the timeout is killed and on_error is applied", async () => {
    const started = Date.now();
    expect(await hook("antigravity", "pre_tool", "sleep 10", { timeout: 0.3 })).toEqual({
      decision: "deny",
      reason: "smial: hook `sleep 10` timed out after 0.3s",
    });
    expect(Date.now() - started).toBeLessThan(3000);
  });

  test("the script runs in the project directory and receives the canonical input", async () => {
    const run = `printf '{"decision":"deny","reason":"%s %s"}' "$(pwd)" "$(cat | grep -o '"harness":"[a-z-]*"' | tr -d '"')"`;
    expect(await hook("antigravity", "pre_tool", run)).toEqual({ decision: "deny", reason: `${env.project} harness:antigravity` });
  });

  test("tools outside match are passed without running the script", async () => {
    expect(await hook("claude-code", "pre_tool", deny, { match: ["read"] })).toEqual({});
    expect(await hook("antigravity", "pre_tool", deny, { match: ["read"] })).toEqual({ decision: "allow" });
  });

  test("decisions are ignored outside pre_tool and stop, and stop can keep the agent running", async () => {
    expect(await hook("claude-code", "post_tool", deny)).toEqual({});
    expect(await hook("antigravity", "session_start", deny)).toEqual({});
    expect(await hook("claude-code", "stop", deny)).toEqual({ decision: "block", reason: "no" });
    expect(await hook("antigravity", "stop", deny)).toEqual({ decision: "continue", reason: "no" });
  });

  test("the same policy blocks the same command in both agents (spike 01 experiment)", async () => {
    const policy = await sandbox.write(
      join(env.project, "policy.sh"),
      `#!/bin/sh\nif grep -q forbidden; then echo '{"decision":"deny","reason":"smial policy: forbidden path"}'; fi\n`,
    );
    const forbid = (target: Target) => (raw: Record<string, any>) =>
      target === "claude-code" ? (raw.tool_input.command = "touch forbidden") : (raw.toolCall.args.CommandLine = "touch forbidden");
    expect(await hook("claude-code", "pre_tool", `sh ${policy}`)).toEqual({});
    expect(await hook("antigravity", "pre_tool", `sh ${policy}`)).toEqual({ decision: "allow" });
    expect(await hook("claude-code", "pre_tool", `sh ${policy}`, {}, forbid("claude-code"))).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: "smial policy: forbidden path" },
    });
    expect(await hook("antigravity", "pre_tool", `sh ${policy}`, {}, forbid("antigravity"))).toEqual({
      decision: "deny",
      reason: "smial policy: forbidden path",
    });
  });

  test("smial hook always exits 0 with a valid response, even with invalid input", async () => {
    const proc = Bun.spawnSync(
      ["bun", join(import.meta.dir, "../src/cli.ts"), "hook", "antigravity", "pre_tool", "--on-error", "deny", "--", "echo '{}'"],
      { stdin: Buffer.from("not json"), env: { ...process.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" } },
    );
    expect(proc.exitCode).toBe(0);
    expect(JSON.parse(proc.stdout.toString())).toMatchObject({ decision: "deny" });
  });
});
