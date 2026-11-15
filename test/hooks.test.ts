import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "../src/build";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const smialfile = `version: 1
targets: [claude-code, antigravity]
hooks:
  - event: pre_tool
    match: [shell]
    run: ./hooks/guard.sh
  - event: stop
    run: echo 'done'
    timeout: 10
`;

const readJson = async (...path: string[]) => JSON.parse(await readFile(join(...path), "utf8"));

describe("H14 portable hooks", () => {
  test("Claude Code registers each hook as a call to the shim", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await build(env, { scope: "project" });
    expect((await readJson(env.project, ".claude", "settings.json")).hooks).toEqual({
      PreToolUse: [
        {
          matcher: "Bash",
          hooks: [{ type: "command", command: "smial hook claude-code pre_tool --match shell --timeout 30 --on-error deny -- './hooks/guard.sh'", timeout: 35 }],
        },
      ],
      Stop: [{ hooks: [{ type: "command", command: "smial hook claude-code stop --timeout 10 --on-error allow -- 'echo '\\''done'\\'''", timeout: 15 }] }],
    });
  });

  test("Antigravity registers the hooks in the hook named smial", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await build(env, { scope: "project" });
    expect(await readJson(env.project, ".agents", "hooks.json")).toEqual({
      smial: {
        PreToolUse: [
          {
            matcher: "^(run_command)$",
            hooks: [{ type: "command", command: "smial hook antigravity pre_tool --match shell --timeout 30 --on-error deny -- './hooks/guard.sh'", timeout: 35 }],
          },
        ],
        Stop: [{ type: "command", command: "smial hook antigravity stop --timeout 10 --on-error allow -- 'echo '\\''done'\\'''", timeout: 15 }],
      },
    });
  });

  test("user scope writes to the global files and keeps manual hooks", async () => {
    await sandbox.write(join(env.home, ".gemini", "config", "hooks.json"), JSON.stringify({ mine: { Stop: [{ command: "x" }] } }));
    await sandbox.write(join(env.home, ".smial", "Smialfile"), smialfile);
    await build(env, { scope: "user" });
    expect(Object.keys(await readJson(env.home, ".gemini", "config", "hooks.json"))).toEqual(["mine", "smial"]);
    expect((await readJson(env.home, ".claude", "settings.json")).hooks.Stop).toHaveLength(1);
  });

  test("without match every tool is matched", async () => {
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code, antigravity]\nhooks:\n  - { event: post_tool, run: log }\n");
    await build(env, { scope: "project" });
    expect((await readJson(env.project, ".claude", "settings.json")).hooks.PostToolUse[0].matcher).toBe("*");
    expect((await readJson(env.project, ".agents", "hooks.json")).smial.PostToolUse[0].matcher).toBe("*");
  });

  test("mcp cannot be matched in Antigravity and is reported", async () => {
    await sandbox.write(
      join(env.project, "Smialfile"),
      "version: 1\ntargets: [claude-code, antigravity]\nhooks:\n  - { event: pre_tool, match: [shell, mcp], run: a }\n  - { event: pre_tool, match: [mcp], run: b }\n",
    );
    const result = await build(env, { scope: "project" });
    expect((await readJson(env.project, ".claude", "settings.json")).hooks.PreToolUse.map(({ matcher }: { matcher: string }) => matcher)).toEqual([
      "Bash|mcp__.*",
      "mcp__.*",
    ]);
    expect((await readJson(env.project, ".agents", "hooks.json")).smial.PreToolUse).toHaveLength(1);
    expect(result.scopes[0]!.losses.map(({ item, result }) => `${item} ${result}`)).toEqual(["hooks[0].match ignored", "hooks[1].match omitted"]);
  });

  test("removing a hook from the Smialfile removes it from both agents", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await build(env, { scope: "project" });
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code, antigravity]\n");
    await build(env, { scope: "project" });
    expect((await readJson(env.project, ".claude", "settings.json")).hooks).toEqual({ PreToolUse: [], Stop: [] });
    expect((await readJson(env.project, ".agents", "hooks.json")).smial).toEqual({ PreToolUse: [], Stop: [] });
  });
});
