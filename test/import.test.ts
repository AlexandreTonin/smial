import { describe, expect, test } from "bun:test";
import { cp, mkdir, readFile, symlink } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { build } from "../src/build";
import { importConfig } from "../src/import";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const json = (value: unknown) => JSON.stringify(value, null, 2);
const readJson = async (...path: string[]) => JSON.parse(await readFile(join(...path), "utf8"));
const readYaml = async (...path: string[]) => parse(await readFile(join(...path), "utf8"));

const guard = "smial hook claude-code pre_tool --match shell --timeout 30 --on-error deny -- './hooks/guard.sh'";
const claudeMcp = {
  mcpServers: {
    docs: { command: "node", args: ["./mcp/docs/index.js"], env: { API_TOKEN: "literal-secret", LEVEL: "debug" } },
    search: { type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer header-secret" } },
    refs: { type: "stdio", command: "refs", env: { REFS_KEY: "${REFS_KEY}" } },
    legacy: { type: "sse", url: "https://example.com/sse" },
  },
};
const claudeSettings = {
  model: "opus",
  permissions: {
    allow: ["Bash(npm run *)", "Read(./src/**)", "Edit(./docs/**)", "Write(./docs/**)", "WebFetch(domain:example.com)", "mcp__docs__search", "WebSearch", "Bash(git:*)"],
    deny: ["Bash(rm -rf *)", "Edit(./secret)", "mcp__danger"],
    defaultMode: "acceptEdits",
  },
  hooks: {
    PreToolUse: [
      { matcher: "Bash", hooks: [{ type: "command", command: guard, timeout: 35 }] },
      { matcher: "Write", hooks: [{ type: "command", command: "./format.sh" }] },
    ],
    PreCompact: [{ hooks: [{ type: "command", command: "save-notes" }] }],
  },
};

async function claudeProject(root = env.project): Promise<void> {
  await sandbox.write(join(root, "AGENTS.md"), "# Agents\n");
  await sandbox.write(join(root, "CLAUDE.md"), "@AGENTS.md\n");
  await sandbox.write(join(root, ".claude", "skills", "review", "SKILL.md"), "# review\n");
  await sandbox.write(join(root, ".claude", "rules", "testing.md"), "---\npaths:\n  - test/**\n---\n\nRun bun test.\n");
  await sandbox.write(join(root, ".mcp.json"), json(claudeMcp));
  await sandbox.write(join(root, ".claude", "settings.json"), json(claudeSettings));
}

describe("H24 import from Claude Code", () => {
  test("instructions, skills, MCP, hooks and permissions become canonical and the rest goes to native", async () => {
    await claudeProject();
    const { warnings } = await importConfig(env, { from: ["claude-code"] });
    expect(await readYaml(env.project, "Smialfile")).toEqual({
      version: 1,
      targets: ["claude-code"],
      instructions: "./AGENTS.md",
      skills: ["./.claude/skills/review"],
      secrets: ["API_TOKEN", "REFS_KEY", "SEARCH_TOKEN"],
      mcp: {
        docs: { command: "node", args: ["./mcp/docs/index.js"], env: { API_TOKEN: "${API_TOKEN}", LEVEL: "debug" } },
        search: { url: "https://example.com/mcp", headers: { Authorization: "Bearer ${SEARCH_TOKEN}" } },
        refs: { command: "refs", env: { REFS_KEY: "${REFS_KEY}" } },
      },
      hooks: [{ event: "pre_tool", match: ["shell"], run: "./hooks/guard.sh" }],
      permissions: {
        allow: ["shell(npm run *)", "read(./src/**)", "write(./docs/**)", "web(example.com)", "mcp(docs/search)"],
        deny: ["shell(rm -rf *)", "mcp(danger/*)"],
      },
      native: {
        "claude-code": {
          mcp: { mcpServers: { legacy: { type: "sse", url: "https://example.com/sse" } } },
          settings: {
            permissions: { allow: ["WebSearch", "Bash(git:*)"], deny: ["Edit(./secret)"], defaultMode: "acceptEdits" },
            hooks: {
              PreToolUse: [{ matcher: "Write", hooks: [{ type: "command", command: "./format.sh" }] }],
              PreCompact: [{ hooks: [{ type: "command", command: "save-notes" }] }],
            },
            model: "opus",
          },
          rules: { "testing.md": "---\npaths:\n  - test/**\n---\n\nRun bun test.\n" },
        },
      },
    });
    expect(await readFile(join(env.project, ".env"), "utf8")).toBe('API_TOKEN="literal-secret"\nSEARCH_TOKEN="header-secret"\n');
    expect(warnings).toContain("claude-code: mcp.docs.env.API_TOKEN: the value was moved to .env as API_TOKEN");
    const smialfile = await readFile(join(env.project, "Smialfile"), "utf8");
    expect(smialfile).not.toContain("literal-secret");
    expect(smialfile).not.toContain("header-secret");
  });

  test("round trip: import and build in a clean directory reproduce the configuration", async () => {
    await claudeProject();
    await importConfig(env, { from: ["claude-code"] });
    const clean = join(env.home, "clean");
    await mkdir(join(clean, ".claude"), { recursive: true });
    for (const file of ["Smialfile", "AGENTS.md", join(".claude", "skills")]) await cp(join(env.project, file), join(clean, file), { recursive: true });
    const result = await build({ home: env.home, project: clean }, { scope: "project" });
    expect(result.scopes[0]!.losses).toEqual([]);
    expect(await readJson(clean, ".mcp.json")).toEqual({
      mcpServers: {
        docs: { type: "stdio", command: "node", args: ["./mcp/docs/index.js"], env: { API_TOKEN: "${API_TOKEN}", LEVEL: "debug" } },
        search: { type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer ${SEARCH_TOKEN}" } },
        refs: claudeMcp.mcpServers.refs,
        legacy: claudeMcp.mcpServers.legacy,
      },
    });
    const settings = await readJson(clean, ".claude", "settings.json");
    expect(settings.model).toBe("opus");
    expect(settings.hooks).toEqual(claudeSettings.hooks);
    expect(settings.permissions.defaultMode).toBe("acceptEdits");
    expect([...settings.permissions.allow].sort()).toEqual([...claudeSettings.permissions.allow].sort());
    expect([...settings.permissions.deny].sort()).toEqual([...claudeSettings.permissions.deny].sort());
    expect(await readFile(join(clean, ".claude", "rules", "testing.md"), "utf8")).toBe("---\npaths:\n  - test/**\n---\n\nRun bun test.\n");
    expect(await readFile(join(clean, "CLAUDE.md"), "utf8")).toContain("@AGENTS.md");
  });

  test("a CLAUDE.md with its own content becomes the instructions file", async () => {
    await sandbox.write(join(env.project, "CLAUDE.md"), "# Project rules\n\nUse Bun.\n");
    await importConfig(env, { from: ["claude-code"] });
    expect((await readYaml(env.project, "Smialfile")).instructions).toBe("./CLAUDE.md");
    const result = await build(env, { scope: "project" });
    expect(result.scopes[0]!.changes).toEqual([]);
  });

  test("an existing Smialfile is kept unless --force, and an empty scope is an error", async () => {
    expect(importConfig(env, { from: ["claude-code"] })).rejects.toThrow("no claude-code configuration found in the project scope");
    await claudeProject();
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\n");
    expect(importConfig(env, { from: ["claude-code"] })).rejects.toThrow("already exists; use --force to overwrite it");
    await importConfig(env, { from: ["claude-code"], force: true });
    expect((await readYaml(env.project, "Smialfile")).targets).toEqual(["claude-code"]);
  });

  test("user scope imports ~/.claude and ~/.claude.json", async () => {
    await sandbox.write(join(env.home, ".claude.json"), json({ numStartups: 9, mcpServers: { docs: { command: "docs" } } }));
    await sandbox.write(join(env.home, ".claude", "settings.json"), json({ permissions: { deny: ["Bash(rm -rf *)"] } }));
    await sandbox.write(join(env.home, ".claude", "CLAUDE.md"), "Be brief.\n");
    await importConfig(env, { from: ["claude-code"], scope: "user" });
    expect(await readYaml(env.home, ".smial", "Smialfile")).toEqual({
      version: 1,
      targets: ["claude-code"],
      instructions: "~/.claude/CLAUDE.md",
      mcp: { docs: { command: "docs" } },
      permissions: { deny: ["shell(rm -rf *)"] },
    });
  });
});

describe("H25 import from Antigravity and combine", () => {
  const agyHook = "smial hook antigravity stop --timeout 10 --on-error allow -- 'notify done'";

  async function antigravityProject(): Promise<void> {
    await sandbox.write(join(env.project, "AGENTS.md"), "# Agents\n");
    await sandbox.write(join(env.project, ".agents", "skills", "commit", "SKILL.md"), "# commit\n");
    await sandbox.write(join(env.project, ".agents", "rules", "backend.md"), "---\ntrigger: glob\nglobs: src/**\n---\n\nUse Bun APIs.\n");
    await sandbox.write(
      join(env.project, ".agents", "mcp_config.json"),
      json({
        mcpServers: {
          docs: { command: "node", args: ["/opt/docs/index.js"], cwd: "/opt/docs" },
          search: { serverUrl: "https://example.com/mcp", headers: { "X-Team": "core" } },
          off: { command: "off", disabled: true },
        },
      }),
    );
    await sandbox.write(
      join(env.project, ".agents", "hooks.json"),
      json({ smial: { Stop: [{ type: "command", command: agyHook, timeout: 15 }] }, lint: { PostToolUse: [{ matcher: "*", hooks: [{ command: "lint" }] }] } }),
    );
  }

  test("Antigravity project configuration becomes canonical and the rest goes to native", async () => {
    await antigravityProject();
    await importConfig(env, { from: ["antigravity"] });
    expect(await readYaml(env.project, "Smialfile")).toEqual({
      version: 1,
      targets: ["antigravity"],
      instructions: "./AGENTS.md",
      skills: ["./.agents/skills/commit"],
      mcp: {
        docs: { command: "node", args: ["/opt/docs/index.js"], cwd: "/opt/docs" },
        search: { url: "https://example.com/mcp", headers: { "X-Team": "core" } },
      },
      hooks: [{ event: "stop", run: "notify done", timeout: 10 }],
      native: {
        antigravity: {
          mcp: { mcpServers: { off: { command: "off", disabled: true } } },
          hooks: { lint: { PostToolUse: [{ matcher: "*", hooks: [{ command: "lint" }] }] } },
          rules: { "backend.md": "---\ntrigger: glob\nglobs: src/**\n---\n\nUse Bun APIs.\n" },
        },
      },
    });
  });

  test("user permissions are canonical only when the translation back is the same rule", async () => {
    await sandbox.write(
      join(env.home, ".gemini", "antigravity-cli", "settings.json"),
      json({
        theme: "dark",
        permissions: {
          allow: ["command(npm run)", "read_file(src)", "write_file(docs)", "read_url(x.com)", "mcp(docs/search)", "command(regex:git .*)"],
          deny: ["command(rm -rf)", "read_file(.env)", "write_file(dist)", "read_url(y.com)", "execute_url(y.com)", "read_url(z.com)"],
        },
      }),
    );
    await importConfig(env, { from: ["antigravity"], scope: "user" });
    const smialfile = await readYaml(env.home, ".smial", "Smialfile");
    expect(smialfile.permissions).toEqual({
      allow: ["shell(npm run *)", "read(src)", "mcp(docs/search)"],
      deny: ["shell(rm -rf *)", "read(.env)", "write(dist)", "web(y.com)"],
    });
    expect(smialfile.native.antigravity.settings).toEqual({
      permissions: { allow: ["write_file(docs)", "read_url(x.com)", "command(regex:git .*)"], deny: ["read_url(z.com)"] },
      theme: "dark",
    });
    const before = await readJson(env.home, ".gemini", "antigravity-cli", "settings.json");
    const result = await build(env, { scope: "user" });
    expect(result.conflicts).toEqual([]);
    const after = await readJson(env.home, ".gemini", "antigravity-cli", "settings.json");
    expect(after).toEqual(before);
  });

  test("importing both agents merges them, and a diverging item follows --prefer", async () => {
    await claudeProject();
    await antigravityProject();
    const { warnings } = await importConfig(env, { prefer: "claude-code" });
    const smialfile = await readYaml(env.project, "Smialfile");
    expect(smialfile.targets).toEqual(["claude-code", "antigravity"]);
    expect(smialfile.skills).toEqual(["./.claude/skills/review", "./.agents/skills/commit"]);
    expect(smialfile.mcp.docs).toEqual({ command: "node", args: ["./mcp/docs/index.js"], env: { API_TOKEN: "${API_TOKEN}", LEVEL: "debug" } });
    expect(smialfile.native.antigravity.mcp.mcpServers).toEqual({
      off: { command: "off", disabled: true },
      docs: { command: "node", args: ["/opt/docs/index.js"], cwd: "/opt/docs" },
      search: { serverUrl: "https://example.com/mcp", headers: { "X-Team": "core" } },
    });
    expect(smialfile.hooks).toEqual([
      { event: "pre_tool", match: ["shell"], run: "./hooks/guard.sh" },
      { event: "stop", run: "notify done", timeout: 10 },
    ]);
    expect(warnings).toContain("mcp.docs differs between agents: claude-code became canonical and the antigravity version went to native.antigravity");
    await build(env, { scope: "project", force: true });
    expect((await readJson(env.project, ".agents", "mcp_config.json")).mcpServers.docs).toEqual({ command: "node", args: ["/opt/docs/index.js"], cwd: "/opt/docs" });
    expect((await readJson(env.project, ".mcp.json")).mcpServers.docs.args).toEqual(["./mcp/docs/index.js"]);
  });

  test("a .claude/skills folder linked to .agents/skills is one skill set, and build leaves it alone", async () => {
    await sandbox.write(join(env.project, "AGENTS.md"), "# Agents\n");
    await sandbox.write(join(env.project, ".agents", "skills", "commit", "SKILL.md"), "# commit\n");
    await mkdir(join(env.project, ".claude"), { recursive: true });
    await symlink("../.agents/skills", join(env.project, ".claude", "skills"));
    const { warnings } = await importConfig(env, { prefer: "claude-code" });
    expect(warnings.filter((warning) => warning.includes("differs"))).toEqual([]);
    const result = await build(env, { scope: "project" });
    expect(result.conflicts).toEqual([]);
    expect(await readFile(join(env.project, ".agents", "skills", "commit", "SKILL.md"), "utf8")).toBe("# commit\n");
  });

  test("different CLAUDE.md and AGENTS.md: the other agent keeps its file through native", async () => {
    await sandbox.write(join(env.project, "CLAUDE.md"), "# Claude rules\n\n@AGENTS.md\n");
    await sandbox.write(join(env.project, "AGENTS.md"), "# Agents\n");
    await sandbox.write(join(env.project, ".agents", "skills", "commit", "SKILL.md"), "# commit\n");
    const { warnings } = await importConfig(env, { prefer: "claude-code" });
    const smialfile = await readYaml(env.project, "Smialfile");
    expect(smialfile.instructions).toBe("./CLAUDE.md");
    expect(smialfile.native.antigravity.instructions).toBe("./AGENTS.md");
    expect(warnings).toContain(`instructions differ: ${join(env.project, "CLAUDE.md")} (claude-code) became canonical and ${join(env.project, "AGENTS.md")} went to native.antigravity`);
    const result = await build(env, { scope: "project" });
    expect(result.scopes[0]!.changes.filter(({ item }) => item.file.endsWith(".md"))).toEqual([]);
    expect(await readFile(join(env.project, "AGENTS.md"), "utf8")).toBe("# Agents\n");
  });

  test("a CLAUDE.md linked to AGENTS.md imports AGENTS.md, so build never links them in a cycle", async () => {
    await sandbox.write(join(env.project, "AGENTS.md"), "# Agents\n");
    await symlink("AGENTS.md", join(env.project, "CLAUDE.md"));
    await sandbox.write(join(env.project, ".agents", "skills", "commit", "SKILL.md"), "# commit\n");
    await importConfig(env, { prefer: "claude-code" });
    expect((await readYaml(env.project, "Smialfile")).instructions).toBe("./AGENTS.md");
    await build(env, { scope: "project", force: true });
    expect(await readFile(join(env.project, "AGENTS.md"), "utf8")).toBe("# Agents\n");
    expect(await readFile(join(env.project, "CLAUDE.md"), "utf8")).toContain("# Agents\n");
  });

  test("--prefer antigravity makes its version canonical", async () => {
    await claudeProject();
    await antigravityProject();
    await importConfig(env, { prefer: "antigravity" });
    const smialfile = await readYaml(env.project, "Smialfile");
    expect(smialfile.mcp.docs).toEqual({ command: "node", args: ["/opt/docs/index.js"], cwd: "/opt/docs" });
    expect(smialfile.native["claude-code"].mcp.mcpServers.docs).toEqual({
      type: "stdio",
      command: "node",
      args: ["./mcp/docs/index.js"],
      env: { API_TOKEN: "${API_TOKEN}", LEVEL: "debug" },
    });
  });

  test("smial import prints the warnings and the next step", async () => {
    await claudeProject();
    const result = sandbox.cli("import", "--from", "claude-code");
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("warning: claude-code: mcp.docs.env.API_TOKEN: the value was moved to .env as API_TOKEN");
    expect(result.stdout).toContain(`wrote ${join(env.project, "Smialfile")}`);
    expect(sandbox.cli("import", "--from", "cursor").stderr).toContain("unknown agent in --from: cursor");
  });
});

describe("credentials outside the common model", () => {
  const importText = async (files: Record<string, unknown>, from: "claude-code" | "antigravity" = "claude-code") => {
    for (const [path, content] of Object.entries(files)) await sandbox.write(join(env.project, path), json(content));
    const { warnings } = await importConfig(env, { from: [from] });
    return { warnings, text: await readFile(join(env.project, "Smialfile"), "utf8"), smialfile: await readYaml(env.project, "Smialfile") };
  };

  test("a native Claude Code server keeps only the reference", async () => {
    const { text, smialfile } = await importText({
      ".mcp.json": {
        mcpServers: {
          extra: { command: "docs", timeout: 60000, env: { API_KEY: "leak-env", MAX_TOKENS: "4096", URL: "${URL:-http://x}" } },
          remote: { type: "sse", url: "https://example.com", headers: { Authorization: "Bearer leak-header" } },
        },
      },
    });
    expect(text).not.toContain("leak-");
    expect(smialfile.secrets).toEqual(["API_KEY", "REMOTE_TOKEN"]);
    expect(smialfile.native["claude-code"].mcp.mcpServers).toEqual({
      extra: { command: "docs", timeout: 60000, env: { API_KEY: "${API_KEY}", MAX_TOKENS: "4096", URL: "${URL:-http://x}" } },
      remote: { type: "sse", url: "https://example.com", headers: { Authorization: "Bearer ${REMOTE_TOKEN}" } },
    });
    expect(await readFile(join(env.project, ".env"), "utf8")).toBe('API_KEY="leak-env"\nREMOTE_TOKEN="leak-header"\n');
  });

  test("a native Antigravity server loses the credential, with a warning", async () => {
    const { text, warnings, smialfile } = await importText({ ".agents/mcp_config.json": { mcpServers: { extra: { command: "docs", disabled: false, env: { API_KEY: "leak-env", LEVEL: "debug" } } } } }, "antigravity");
    expect(text).not.toContain("leak-");
    expect(smialfile.native.antigravity.mcp.mcpServers.extra).toEqual({ command: "docs", disabled: false, env: { LEVEL: "debug" } });
    expect(warnings).toContain("antigravity: mcp.extra.env.API_KEY: omitted, because Antigravity does not expand ${VAR}");
  });

  test("credentials in settings.env go to .env and the other variables stay", async () => {
    const { text, smialfile } = await importText({ ".claude/settings.json": { env: { SERVICE_API_KEY: "leak-settings", MAX_THINKING_TOKENS: "8000", USE_KEYCHAIN: "true" } } });
    expect(text).not.toContain("leak-");
    expect(smialfile.secrets).toEqual(["SERVICE_API_KEY"]);
    expect(smialfile.native["claude-code"].settings.env).toEqual({ MAX_THINKING_TOKENS: "8000", USE_KEYCHAIN: "true" });
  });

  test("two servers with the same variable and different values keep both", async () => {
    const { smialfile } = await importText({ ".mcp.json": { mcpServers: { a: { command: "a", env: { API_KEY: "one" } }, b: { command: "b", env: { API_KEY: "two" } } } } });
    expect(smialfile.mcp.b.env).toEqual({ API_KEY: "${B_API_KEY}" });
    expect(await readFile(join(env.project, ".env"), "utf8")).toBe('API_KEY="one"\nB_API_KEY="two"\n');
  });

  test("a credential in args or in the URL is kept, with a warning that does not show it", async () => {
    const { warnings } = await importText({
      ".mcp.json": {
        mcpServers: {
          flag: { command: "a", args: ["--token=inline-value"] },
          pair: { command: "b", args: ["--api-key", "inline-value", "--verbose"] },
          clean: { command: "c", args: ["--token=${TOKEN}", "--no-auth", "--verbose"] },
          query: { type: "http", url: "https://example.com/mcp?api_key=inline-value" },
        },
      },
    });
    const inline = warnings.filter((warning) => warning.includes("looks like"));
    expect(inline).toEqual([
      "claude-code: mcp.flag.args[0]: looks like a credential and was copied as it is; move it to env",
      "claude-code: mcp.pair.args[0]: looks like a credential and was copied as it is; move it to env",
      "claude-code: mcp.query.url: looks like it has a credential and was copied as it is; move it to headers",
    ]);
    expect(inline.join()).not.toContain("inline-value");
  });

  test("a secret with different values in the two agents is reported", async () => {
    await sandbox.write(join(env.project, ".mcp.json"), json({ mcpServers: { a: { command: "a", env: { API_KEY: "one" } } } }));
    await sandbox.write(join(env.project, ".agents", "mcp_config.json"), json({ mcpServers: { b: { command: "b", env: { API_KEY: "two" } } } }));
    const { warnings } = await importConfig(env, { from: ["claude-code", "antigravity"] });
    expect(warnings).toContain("API_KEY has different values in the agents; kept the one from claude-code");
  });
});
