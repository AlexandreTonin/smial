import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { claudeCodePaths, manifestPath, selectScopes, type Env } from "../src/paths";

let root: string;
let env: Env;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "smial-"));
  env = { home: join(root, "home"), project: join(root, "project") };
  await mkdir(join(env.home, ".smial"), { recursive: true });
  await mkdir(env.project);
});

afterEach(() => rm(root, { recursive: true, force: true }));

describe("H10 separate user and project scopes", () => {
  test("user scope targets only global Claude Code files", () => {
    const paths = Object.values(claudeCodePaths("user", env));
    expect(paths.every((path) => path.startsWith(env.home))).toBe(true);
    expect(claudeCodePaths("user", env).mcp).toBe(join(env.home, ".claude.json"));
  });

  test("project scope targets only project Claude Code files", () => {
    const paths = Object.values(claudeCodePaths("project", env));
    expect(paths.every((path) => path.startsWith(env.project))).toBe(true);
    expect(claudeCodePaths("project", env).mcp).toBe(join(env.project, ".mcp.json"));
  });

  test("without --scope, only scopes whose Smialfile exists are processed", async () => {
    expect(await selectScopes(undefined, env)).toEqual([]);
    await writeFile(join(env.project, "Smialfile"), "version: 1\n");
    expect(await selectScopes(undefined, env)).toEqual(["project"]);
    await writeFile(join(env.home, ".smial", "Smialfile"), "version: 1\n");
    expect(await selectScopes(undefined, env)).toEqual(["user", "project"]);
  });

  test("an explicit --scope is respected", async () => {
    expect(await selectScopes("user", env)).toEqual(["user"]);
  });

  test("manifests live outside the repository, one per project", () => {
    expect(manifestPath("user", env)).toBe(join(env.home, ".smial", "state", "user.json"));
    expect(manifestPath("project", env).startsWith(join(env.home, ".smial", "state"))).toBe(true);
    expect(manifestPath("project", env)).not.toBe(manifestPath("project", { ...env, project: "/other" }));
  });
});
