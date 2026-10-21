import { describe, expect, test } from "bun:test";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const smialfile = 'version: 1\ntargets: [claude-code]\nmcp:\n  a: { command: a1 }\npermissions:\n  deny: ["shell(rm -rf *)"]\n';

async function snapshot(): Promise<Record<string, number>> {
  const files: Record<string, number> = {};
  for (const dir of [env.home, env.project]) {
    for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) files[join(entry.parentPath, entry.name)] = (await stat(join(entry.parentPath, entry.name))).mtimeMs;
    }
  }
  return files;
}

describe("H09 build summary", () => {
  test("the summary lists added, changed and removed items per file", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    const first = sandbox.cli("build");
    expect(first.code).toBe(0);
    expect(first.stdout).toBe(
      `project:\n  ${join(env.project, ".mcp.json")}\n    + mcpServers.a\n  ${join(env.project, ".claude", "settings.json")}\n    + permissions.deny "Bash(rm -rf *)"\n`,
    );
    await sandbox.write(join(env.project, "Smialfile"), 'version: 1\ntargets: [claude-code]\nmcp:\n  a: { command: a2 }\n');
    expect(sandbox.cli("build").stdout).toBe(
      `project:\n  ${join(env.project, ".mcp.json")}\n    ~ mcpServers.a\n  ${join(env.project, ".claude", "settings.json")}\n    - permissions.deny "Bash(rm -rf *)"\n`,
    );
  });

  test("--dry-run shows the summary and writes nothing", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    const result = sandbox.cli("build", "--dry-run");
    expect(result.stdout).toContain("+ mcpServers.a");
    expect(result.stdout).toContain("dry run; nothing was written");
    expect(Object.keys(await snapshot())).toEqual([join(env.project, "Smialfile")]);
  });

  test("a second build reports nothing to do and changes no file or modification time", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    sandbox.cli("build");
    const before = await snapshot();
    await Bun.sleep(20);
    const second = sandbox.cli("build");
    expect(second.stdout).toBe("project:\n  nothing to do\n");
    expect(await snapshot()).toEqual(before);
  });

  test("--json prints the summary as JSON", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    const summary = JSON.parse(sandbox.cli("build", "--json").stdout);
    expect(summary.written).toBe(true);
    expect(summary.conflicts).toBe(0);
    expect(summary.scopes[0].changes).toEqual([
      { action: "create", kind: "json", file: join(env.project, ".mcp.json"), path: ["mcpServers", "a"], value: { type: "stdio", command: "a1" } },
      { action: "create", kind: "json-entry", file: join(env.project, ".claude", "settings.json"), path: ["permissions", "deny"], value: "Bash(rm -rf *)" },
    ]);
  });

  test("user scope paths are shown relative to ~", async () => {
    await sandbox.write(join(env.home, ".smial", "Smialfile"), smialfile);
    expect(sandbox.cli("build", "--scope", "user").stdout).toContain("  ~/.claude.json\n");
  });
});
