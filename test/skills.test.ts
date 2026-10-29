import { describe, expect, test } from "bun:test";
import { lstat, mkdir, readlink, rm } from "node:fs/promises";
import { join } from "node:path";
import { build } from "../src/build";
import { formatSummary } from "../src/build/summary";
import { SmialfileError } from "../src/smialfile/errors";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const smialfile = "version: 1\ntargets: [claude-code]\nskills: [./skills/commit]\n";

describe("H05 skills in Claude Code", () => {
  test("each skill becomes a relative symlink in the project skills folder", async () => {
    await sandbox.write(join(env.project, "skills", "commit", "SKILL.md"), "---\nname: commit\n---\n");
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await build(env, { scope: "project" });
    const link = join(env.project, ".claude", "skills", "commit");
    expect((await lstat(link)).isSymbolicLink()).toBe(true);
    expect(await readlink(link)).toBe("../../skills/commit");
    expect(await Bun.file(join(link, "SKILL.md")).exists()).toBe(true);
  });

  test("user scope links into ~/.claude/skills", async () => {
    await sandbox.write(join(env.home, ".smial", "skills", "commit", "SKILL.md"), "");
    await sandbox.write(join(env.home, ".smial", "Smialfile"), smialfile);
    await build(env, { scope: "user" });
    expect(await readlink(join(env.home, ".claude", "skills", "commit"))).toBe(join(env.home, ".smial", "skills", "commit"));
  });

  test("a folder without SKILL.md is a validation error", async () => {
    await mkdir(join(env.project, "skills", "commit"), { recursive: true });
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    const error = await build(env, { scope: "project" }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SmialfileError);
    expect((error as SmialfileError).issues).toEqual([`${join(env.project, "Smialfile")}: skills: ${join(env.project, "skills", "commit")} has no SKILL.md`]);
  });

  test("two skills with the same folder name are a validation error", async () => {
    await sandbox.write(join(env.project, "a", "commit", "SKILL.md"), "");
    await sandbox.write(join(env.project, "b", "commit", "SKILL.md"), "");
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code]\nskills: [./a/commit, ./b/commit]\n");
    const error = await build(env, { scope: "project" }).catch((e: unknown) => e);
    expect((error as SmialfileError).issues).toEqual([`${join(env.project, "Smialfile")}: skills: more than one skill named commit`]);
  });

  test("a manual skill with the same name is not overwritten and is reported as a conflict", async () => {
    await sandbox.write(join(env.project, "skills", "commit", "SKILL.md"), "");
    await sandbox.write(join(env.project, ".claude", "skills", "commit", "SKILL.md"), "manual");
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    const result = await build(env, { scope: "project" });
    expect(result.written).toBe(false);
    expect(result.conflicts.map(({ reason }) => reason)).toEqual(["is a directory not created by smial; rename or remove it manually"]);
    expect((await lstat(join(env.project, ".claude", "skills", "commit"))).isDirectory()).toBe(true);
  });

  test("--force does not replace a manual skill folder and writes nothing", async () => {
    await sandbox.write(join(env.project, "AGENTS.md"), "");
    await sandbox.write(join(env.project, "skills", "commit", "SKILL.md"), "");
    await sandbox.write(join(env.project, ".claude", "skills", "commit", "SKILL.md"), "manual");
    await sandbox.write(join(env.project, "Smialfile"), `${smialfile}instructions: ./AGENTS.md\n`);
    const result = await build(env, { scope: "project", force: true });
    expect(result.written).toBe(false);
    expect(result.conflicts.map(({ reason }) => reason)).toEqual(["is a directory not created by smial; rename or remove it manually"]);
    expect(await Bun.file(join(env.project, ".claude", "skills", "commit", "SKILL.md")).text()).toBe("manual");
    expect(await Bun.file(join(env.project, "CLAUDE.md")).exists()).toBe(false);
    expect(formatSummary(result, env.home)).toEndWith("conflicts found; nothing was written\n");
  });

  test("--force does not delete a folder that replaced a generated skill link", async () => {
    await sandbox.write(join(env.project, "skills", "commit", "SKILL.md"), "");
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await build(env, { scope: "project" });
    const link = join(env.project, ".claude", "skills", "commit");
    await rm(link);
    await sandbox.write(join(link, "SKILL.md"), "manual");
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code]\n");
    const result = await build(env, { scope: "project", force: true });
    expect(result.written).toBe(false);
    expect(await Bun.file(join(link, "SKILL.md")).text()).toBe("manual");
  });

  test("removing a skill from the Smialfile removes its link", async () => {
    await sandbox.write(join(env.project, "skills", "commit", "SKILL.md"), "");
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await build(env, { scope: "project" });
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code]\n");
    await build(env, { scope: "project" });
    expect(await lstat(join(env.project, ".claude", "skills", "commit")).catch(() => undefined)).toBeUndefined();
  });
});
