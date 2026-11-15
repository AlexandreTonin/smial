import { describe, expect, test } from "bun:test";
import { chmod, readFile } from "node:fs/promises";
import { join } from "node:path";
import { run } from "../src/run";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const smialfile = `version: 1
targets: [claude-code, antigravity]
secrets: [DOCS_TOKEN]
permissions:
  deny: ["shell(rm -rf *)"]
`;

async function agent(name: string, version: string, exit = 0): Promise<void> {
  const record = join(env.home, `${name}.txt`);
  const script = `#!/bin/sh\nif [ "$1" = "--version" ]; then echo ${version}; exit 0; fi\necho "args=$* token=$DOCS_TOKEN cwd=$(pwd)" > ${record}\nexit ${exit}\n`;
  await chmod(await sandbox.write(join(env.home, "bin", name), script), 0o755);
}

const environment = (extra: Record<string, string> = {}) => ({ PATH: `${join(env.home, "bin")}:/usr/bin:/bin`, ...extra });
const recorded = (name: string) => readFile(join(env.home, `${name}.txt`), "utf8").catch(() => undefined);

function runner(extra: Record<string, string> = {}) {
  const output: string[] = [];
  return { output, options: { environment: environment(extra), log: (text: string) => void output.push(text) } };
}

describe("H23 run", () => {
  test("builds, checks and opens Claude Code with the secrets and the arguments", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await sandbox.write(join(env.project, ".env"), "DOCS_TOKEN=from-dotenv\n");
    await agent("claude", "2.1.300", 7);
    const { options } = runner();
    expect(await run("claude-code", env, { ...options, args: ["-p", "hello"] })).toBe(7);
    expect(await recorded("claude")).toBe(`args=-p hello token=from-dotenv cwd=${env.project}\n`);
    expect(await readFile(join(env.project, ".claude", "settings.json"), "utf8")).toContain("Bash(rm -rf *)");
  });

  test("opens agy for antigravity and does not require the other agent", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await agent("agy", "1.2.11");
    const { options } = runner({ DOCS_TOKEN: "from-env" });
    expect(await run("antigravity", env, options)).toBe(0);
    expect(await recorded("agy")).toBe(`args= token=from-env cwd=${env.project}\n`);
  });

  test("a doctor failure blocks the agent and shows the fix; --force opens anyway", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await agent("claude", "2.1.300");
    const blocked = runner();
    expect(await run("claude-code", env, blocked.options)).toBe(1);
    expect(await recorded("claude")).toBeUndefined();
    expect(blocked.output.join("")).toContain("FAIL  DOCS_TOKEN: not defined");
    expect(blocked.output.join("")).toContain("fix: export DOCS_TOKEN");
    expect(await run("claude-code", env, { ...runner().options, force: true })).toBe(0);
    expect(await recorded("claude")).toBe(`args= token= cwd=${env.project}\n`);
  });

  test("warnings do not block the agent", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await agent("claude", "2.9.0");
    const { options, output } = runner({ DOCS_TOKEN: "x" });
    expect(await run("claude-code", env, options)).toBe(0);
    expect(output.join("")).toContain("warn  claude-code: version 2.9.0 differs from the supported 2.1.300");
  });

  test("smial run passes the arguments after -- and returns the agent exit code", async () => {
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code]\n");
    await agent("claude", "2.1.300", 3);
    const proc = Bun.spawnSync(["bun", join(import.meta.dir, "../src/cli.ts"), "run", "claude-code", "--", "--model", "x"], {
      cwd: env.project,
      env: { ...process.env, HOME: env.home, PATH: `${join(env.home, "bin")}:${process.env.PATH}`, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" },
    });
    expect(proc.exitCode).toBe(3);
    expect(await recorded("claude")).toBe(`args=--model x token= cwd=${env.project}\n`);
  });
});
