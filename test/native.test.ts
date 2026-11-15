import { describe, expect, test } from "bun:test";
import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "../src/build";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const smialfile = `version: 1
targets: [claude-code, antigravity]
native:
  claude-code:
    settings:
      model: opus
      hooks: { PreCompact: [{ hooks: [{ type: command, command: save-notes }] }] }
    rules:
      testing.md: { paths: ["test/**"], content: "Run bun test." }
  antigravity:
    hooks:
      lint: { enabled: false }
    rules:
      backend.md: { trigger: glob, globs: "src/**", content: "Use Bun APIs." }
      style.md: "Keep functions small."
`;

const readJson = async (...path: string[]) => JSON.parse(await readFile(join(...path), "utf8"));
const exists = (path: string) => access(path).then(() => true, () => false);

describe("H16 native block", () => {
  test("JSON keys are merged into the agent files without translation", async () => {
    await sandbox.write(join(env.project, ".claude", "settings.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [] }] } }));
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await build(env, { scope: "project" });
    expect(await readJson(env.project, ".claude", "settings.json")).toEqual({
      hooks: { Stop: [{ hooks: [] }], PreCompact: [{ hooks: [{ type: "command", command: "save-notes" }] }] },
      model: "opus",
    });
    expect(await readJson(env.project, ".agents", "hooks.json")).toEqual({ lint: { enabled: false } });
  });

  test("rules are written as whole files with their frontmatter", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await build(env, { scope: "project" });
    expect(await readFile(join(env.project, ".claude", "rules", "testing.md"), "utf8")).toBe('---\npaths:\n  - test/**\n---\n\nRun bun test.\n');
    expect(await readFile(join(env.project, ".agents", "rules", "backend.md"), "utf8")).toBe("---\ntrigger: glob\nglobs: src/**\n---\n\nUse Bun APIs.\n");
    expect(await readFile(join(env.project, ".agents", "rules", "style.md"), "utf8")).toBe("Keep functions small.\n");
  });

  test("what leaves the Smialfile is removed, and the rest is kept", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await build(env, { scope: "project" });
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code, antigravity]\n");
    await build(env, { scope: "project" });
    expect(await readJson(env.project, ".claude", "settings.json")).toEqual({ hooks: {} });
    expect(await exists(join(env.project, ".agents", "rules", "backend.md"))).toBe(false);
    expect(await exists(join(env.project, ".claude", "rules", "testing.md"))).toBe(false);
  });

  test("Antigravity settings have no project file and are reported", async () => {
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [antigravity]\nnative:\n  antigravity:\n    settings: { theme: dark }\n");
    const result = await build(env, { scope: "project" });
    expect(result.scopes[0]!.losses).toMatchObject([{ target: "antigravity", item: "native.antigravity.settings", result: "ignored" }]);
  });

  test("a native key replaces the portable item for that agent only", async () => {
    await sandbox.write(
      join(env.project, "Smialfile"),
      "version: 1\ntargets: [claude-code, antigravity]\nmcp:\n  docs: { command: node }\nnative:\n  claude-code:\n    mcp: { mcpServers: { docs: { command: other } } }\n",
    );
    await build(env, { scope: "project" });
    expect((await readJson(env.project, ".mcp.json")).mcpServers.docs).toEqual({ command: "other" });
    expect((await readJson(env.project, ".agents", "mcp_config.json")).mcpServers.docs).toEqual({ command: "node" });
  });

  test("native lists are merged with the generated and the manual entries", async () => {
    await sandbox.write(join(env.project, ".claude", "settings.json"), JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }));
    await sandbox.write(
      join(env.project, "Smialfile"),
      'version: 1\ntargets: [claude-code]\npermissions:\n  allow: ["shell(npm test)"]\nnative:\n  claude-code:\n    settings: { permissions: { allow: [WebSearch] } }\n',
    );
    await build(env, { scope: "project" });
    expect((await readJson(env.project, ".claude", "settings.json")).permissions.allow).toEqual(["Bash(ls)", "Bash(npm test)", "WebSearch"]);
  });

  test("build --target keeps the items of the other agent", async () => {
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code, antigravity]\nmcp:\n  docs: { command: node }\n");
    await build(env, { scope: "project" });
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code, antigravity]\nmcp:\n  docs: { command: bun }\n");
    await build(env, { scope: "project", target: "claude-code" });
    expect((await readJson(env.project, ".mcp.json")).mcpServers.docs.command).toBe("bun");
    expect((await readJson(env.project, ".agents", "mcp_config.json")).mcpServers.docs.command).toBe("node");
    await build(env, { scope: "project" });
    expect((await readJson(env.project, ".agents", "mcp_config.json")).mcpServers.docs.command).toBe("bun");
  });

  test("rule names must be plain file names", async () => {
    await sandbox.write(join(env.project, "Smialfile"), 'version: 1\ntargets: [antigravity]\nnative:\n  antigravity:\n    rules:\n      "../x.md": "x"\n');
    expect(build(env, { scope: "project" })).rejects.toThrow("rule names must be file names ending in .md");
  });
});
