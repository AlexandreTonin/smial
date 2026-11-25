import { describe, expect, test } from "bun:test";
import { readdir, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";
import { build } from "../src/build";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const smialfile = `version: 1
targets: [antigravity]
instructions: ./docs/AGENTS.md
skills: [./skills/commit]
secrets: [DOCS_TOKEN]
mcp:
  docs:
    command: node
    args: [./mcp/docs/index.js, --verbose]
    env: { DOCS_TOKEN: "\${DOCS_TOKEN}", API_KEY: "\${DOCS_TOKEN}", LEVEL: debug }
    cwd: ./mcp
  search:
    url: https://example.com/mcp
    headers: { Authorization: "Bearer \${DOCS_TOKEN}", X-Team: core }
`;

async function writeProject(root: string, content = smialfile): Promise<void> {
  await sandbox.write(join(root, "skills", "commit", "SKILL.md"), "# commit\n");
  await sandbox.write(join(root, "Smialfile"), content);
}

async function allFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name));
}

describe("H11 instructions, skills and MCP in Antigravity", () => {
  test("project scope writes .agents/mcp_config.json in the Antigravity format (golden file)", async () => {
    await writeProject(env.project);
    await build(env, { scope: "project" });
    const generated = await readFile(join(env.project, ".agents", "mcp_config.json"), "utf8");
    expect(generated).toBe(await readFile(join(import.meta.dir, "golden", "antigravity.mcp.project.json"), "utf8"));
  });

  test("project scope links AGENTS.md at the root and skills in .agents/skills", async () => {
    await writeProject(env.project);
    await build(env, { scope: "project" });
    expect(await readlink(join(env.project, "AGENTS.md"))).toBe("docs/AGENTS.md");
    expect(await readlink(join(env.project, ".agents", "skills", "commit"))).toBe("../../skills/commit");
  });

  test("an AGENTS.md already at the root needs no link", async () => {
    await sandbox.write(join(env.project, "AGENTS.md"), "# Agents\n");
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [antigravity]\ninstructions: ./AGENTS.md\n");
    const result = await build(env, { scope: "project" });
    expect(result.scopes[0]!.changes).toEqual([]);
  });

  test("user scope links instructions and skills for the app and for the CLI", async () => {
    await writeProject(join(env.home, ".smial"));
    await build(env, { scope: "user" });
    const gemini = join(env.home, ".gemini");
    expect(await readlink(join(gemini, "config", "AGENTS.md"))).toBe(join(env.home, ".smial", "docs", "AGENTS.md"));
    expect(await readlink(join(gemini, "config", "skills", "commit"))).toBe(join(env.home, ".smial", "skills", "commit"));
    expect(await readlink(join(gemini, "antigravity-cli", "skills", "commit"))).toBe(join(env.home, ".smial", "skills", "commit"));
    const config = JSON.parse(await readFile(join(gemini, "config", "mcp_config.json"), "utf8"));
    expect(Object.keys(config.mcpServers)).toEqual(["docs", "search"]);
  });

  test("entries that cite secrets are omitted and reported", async () => {
    await writeProject(env.project);
    const result = await build(env, { scope: "project" });
    expect(result.scopes[0]!.losses.map(({ item, result }) => `${item} ${result}`)).toEqual([
      "mcp.docs.env.DOCS_TOKEN omitted",
      "mcp.docs.env.API_KEY omitted",
      "mcp.search.headers.Authorization omitted",
    ]);
    expect(result.scopes[0]!.losses[0]!.reason).toContain("inherits the value from the environment set by smial run");
    expect(result.scopes[0]!.losses[1]!.reason).toContain("set this variable manually");
  });

  test("paths inside the project are relative in the project scope and absolute in the user scope", async () => {
    await writeProject(env.project, smialfile.replace("cwd: ./mcp", "cwd: ."));
    await build(env, { scope: "project" });
    const project = JSON.parse(await readFile(join(env.project, ".agents", "mcp_config.json"), "utf8"));
    expect(project.mcpServers.docs).toMatchObject({ args: ["./mcp/docs/index.js", "--verbose"], cwd: "." });
    await writeProject(join(env.home, ".smial"));
    await build(env, { scope: "user" });
    const user = JSON.parse(await readFile(join(env.home, ".gemini", "config", "mcp_config.json"), "utf8"));
    expect(user.mcpServers.docs).toMatchObject({ args: [join(env.home, ".smial", "mcp", "docs", "index.js"), "--verbose"], cwd: join(env.home, ".smial", "mcp") });
  });

  test("no secret value appears in any generated file", async () => {
    process.env.DOCS_TOKEN = "super-secret-value";
    await writeProject(env.project);
    await build(env, { scope: "project" });
    delete process.env.DOCS_TOKEN;
    for (const file of await allFiles(join(env.project, ".agents"))) expect(await readFile(file, "utf8")).not.toContain("super-secret-value");
  });

  test("both targets are generated from the same Smialfile", async () => {
    await writeProject(env.project, smialfile.replace("targets: [antigravity]", "targets: [claude-code, antigravity]"));
    await build(env, { scope: "project" });
    const claude = JSON.parse(await readFile(join(env.project, ".mcp.json"), "utf8"));
    const antigravity = JSON.parse(await readFile(join(env.project, ".agents", "mcp_config.json"), "utf8"));
    expect(claude.mcpServers.search.url).toBe("https://example.com/mcp");
    expect(antigravity.mcpServers.search.serverUrl).toBe("https://example.com/mcp");
  });
});
