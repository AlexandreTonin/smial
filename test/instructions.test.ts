import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "../src/build";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const projectSmialfile = "version: 1\ntargets: [claude-code]\ninstructions: ./AGENTS.md\n";

describe("H04 instructions in Claude Code", () => {
  test("CLAUDE.md is created with only the block when missing", async () => {
    await sandbox.write(join(env.project, "Smialfile"), projectSmialfile);
    await build(env, { scope: "project" });
    expect(await readFile(join(env.project, "CLAUDE.md"), "utf8")).toBe("<!-- smial:begin -->\n@AGENTS.md\n<!-- smial:end -->\n");
  });

  test("content outside the block is preserved byte for byte", async () => {
    const manual = "# Project\n\nManual rules.";
    await sandbox.write(join(env.project, "CLAUDE.md"), manual);
    await sandbox.write(join(env.project, "Smialfile"), projectSmialfile);
    await build(env, { scope: "project" });
    const first = await readFile(join(env.project, "CLAUDE.md"), "utf8");
    expect(first.startsWith(manual)).toBe(true);
    await sandbox.write(join(env.project, "Smialfile"), projectSmialfile.replace("./AGENTS.md", "./docs/AGENTS.md"));
    await build(env, { scope: "project" });
    const second = await readFile(join(env.project, "CLAUDE.md"), "utf8");
    expect(second).toBe(first.replace("@AGENTS.md", "@docs/AGENTS.md"));
  });

  test("user scope writes ~/.claude/CLAUDE.md with a home-relative import", async () => {
    await sandbox.write(join(env.home, ".smial", "Smialfile"), projectSmialfile);
    await build(env, { scope: "user" });
    expect(await readFile(join(env.home, ".claude", "CLAUDE.md"), "utf8")).toContain("@~/.smial/AGENTS.md");
  });

  test("removing instructions removes the block and keeps manual content", async () => {
    await sandbox.write(join(env.project, "CLAUDE.md"), "# Project\n");
    await sandbox.write(join(env.project, "Smialfile"), projectSmialfile);
    await build(env, { scope: "project" });
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code]\n");
    await build(env, { scope: "project" });
    expect(await readFile(join(env.project, "CLAUDE.md"), "utf8")).toBe("# Project\n");
  });
});

describe("H01 errors stop the build", () => {
  test("an invalid Smialfile writes nothing and exits with 1", async () => {
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code]\ninstructions: ./AGENTS.md\nskill: []\n");
    const result = sandbox.cli("build");
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("unknown field `skill`; did you mean `skills`?");
    expect(await Bun.file(join(env.project, "CLAUDE.md")).exists()).toBe(false);
    expect(await Bun.file(join(env.home, ".smial", "state")).exists()).toBe(false);
  });
});
