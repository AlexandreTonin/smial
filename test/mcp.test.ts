import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "../src/build";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const smialfile = `version: 1
targets: [claude-code]
secrets: [DOCS_TOKEN]
mcp:
  docs:
    command: node
    args: [./mcp/docs/index.js, --verbose]
    env: { DOCS_TOKEN: "\${DOCS_TOKEN}" }
  search:
    url: https://example.com/mcp
    headers: { Authorization: "Bearer \${DOCS_TOKEN}" }
`;

async function allFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

describe("H06 MCP servers in Claude Code", () => {
  test("project scope writes .mcp.json in the Claude Code format (golden file)", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await build(env, { scope: "project" });
    expect(await readFile(join(env.project, ".mcp.json"), "utf8")).toBe(await readFile(join(import.meta.dir, "golden", "mcp.project.json"), "utf8"));
  });

  test("user scope writes mcpServers in ~/.claude.json and keeps the other keys", async () => {
    await sandbox.write(join(env.home, ".claude.json"), JSON.stringify({ numStartups: 3, mcpServers: { manual: { command: "x" } } }));
    await sandbox.write(join(env.home, ".smial", "Smialfile"), smialfile);
    await build(env, { scope: "user" });
    const config = JSON.parse(await readFile(join(env.home, ".claude.json"), "utf8"));
    expect(config.numStartups).toBe(3);
    expect(Object.keys(config.mcpServers)).toEqual(["manual", "docs", "search"]);
    expect(config.mcpServers.docs.args[0]).toBe(join(env.home, ".smial", "mcp", "docs", "index.js"));
  });

  test("no secret value appears in any generated file", async () => {
    process.env.DOCS_TOKEN = "super-secret-value";
    await sandbox.write(join(env.project, ".env"), "DOCS_TOKEN=super-secret-value\n");
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await build(env, { scope: "project" });
    delete process.env.DOCS_TOKEN;
    const generated = [...(await allFiles(env.home)), join(env.project, ".mcp.json")];
    for (const file of generated) expect(await readFile(file, "utf8")).not.toContain("super-secret-value");
  });

  test("cwd has no equivalent in Claude Code and is reported as a loss", async () => {
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code]\nmcp:\n  docs: { command: node, cwd: ./mcp }\n");
    const result = await build(env, { scope: "project" });
    expect(result.scopes[0]!.losses).toEqual([
      {
        target: "claude-code",
        item: "mcp.docs.cwd",
        original: join(env.project, "mcp"),
        result: "ignored",
        reason: "Claude Code has no working directory setting for MCP servers; the server starts in the directory where claude runs",
      },
    ]);
  });
});
