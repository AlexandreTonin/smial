import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SmialfileError } from "../src/smialfile/errors";
import { resolveSmialfile } from "../src/smialfile/inherit";

let root: string;
let home: string;
let project: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "smial-"));
  home = join(root, "home");
  project = join(root, "project");
  await mkdir(join(home, ".smial"), { recursive: true });
  await mkdir(project);
});

afterEach(() => rm(root, { recursive: true, force: true }));

const userFile = () => join(home, ".smial", "Smialfile");
const projectFile = () => join(project, "Smialfile");

async function resolveWith(parent: string, child: string) {
  await writeFile(userFile(), parent);
  await writeFile(projectFile(), child);
  return resolveSmialfile(projectFile(), home);
}

async function errorOf(promise: Promise<unknown>): Promise<string[]> {
  const error = await promise.then(() => undefined, (e: unknown) => e);
  if (!(error instanceof SmialfileError)) throw new Error("expected SmialfileError");
  return error.issues;
}

describe("H03 inherit from another Smialfile", () => {
  test("maps are combined by key and the child wins the whole entry", async () => {
    const { smialfile } = await resolveWith(
      "version: 1\nmcp:\n  a: { command: parent-a, args: [x] }\n  b: { command: parent-b }\n",
      "version: 1\nfrom: ~/.smial/Smialfile\ntargets: [claude-code]\nmcp:\n  a: { command: child-a }\n",
    );
    expect(smialfile.mcp).toEqual({ a: { command: "child-a" }, b: { command: "parent-b" } });
  });

  test("lists are concatenated without duplicates", async () => {
    const { smialfile } = await resolveWith(
      'version: 1\nsecrets: [A, B]\npermissions:\n  deny: ["shell(rm -rf *)"]\n',
      'version: 1\nfrom: ~/.smial/Smialfile\ntargets: [claude-code]\nsecrets: [B, C]\npermissions:\n  deny: ["shell(rm -rf *)", "read(./.env)"]\n',
    );
    expect(smialfile.secrets).toEqual(["A", "B", "C"]);
    expect(smialfile.permissions).toEqual({ deny: ["shell(rm -rf *)", "read(./.env)"] });
  });

  test("hooks are deduplicated by content", async () => {
    const hook = "hooks:\n  - { event: stop, run: notify }\n";
    const { smialfile } = await resolveWith(`version: 1\n${hook}`, `version: 1\nfrom: ~/.smial/Smialfile\ntargets: [claude-code]\n${hook}`);
    expect(smialfile.hooks).toEqual([{ event: "stop", run: "notify" }]);
  });

  test("targets of the child replace the parent list", async () => {
    const { smialfile } = await resolveWith(
      "version: 1\ntargets: [claude-code, antigravity]\n",
      "version: 1\nfrom: ~/.smial/Smialfile\ntargets: [antigravity]\n",
    );
    expect(smialfile.targets).toEqual(["antigravity"]);
  });

  test("targets are inherited when the child omits them", async () => {
    const { smialfile } = await resolveWith("version: 1\ntargets: [claude-code]\n", "version: 1\nfrom: ~/.smial/Smialfile\n");
    expect(smialfile.targets).toEqual(["claude-code"]);
  });

  test("native is combined by agent and by file key", async () => {
    const { smialfile } = await resolveWith(
      "version: 1\nnative:\n  claude-code:\n    settings: { a: 1, b: 1 }\n    mcp: { x: 1 }\n",
      "version: 1\nfrom: ~/.smial/Smialfile\ntargets: [claude-code]\nnative:\n  claude-code:\n    settings: { b: 2 }\n",
    );
    expect(smialfile.native).toEqual({ "claude-code": { settings: { a: 1, b: 2 }, mcp: { x: 1 } } });
  });

  test("a missing from is an error", async () => {
    await writeFile(projectFile(), "version: 1\nfrom: ./missing\ntargets: [claude-code]\n");
    expect(await errorOf(resolveSmialfile(projectFile(), home))).toEqual([`${projectFile()}: from: ${join(project, "missing")} not found`]);
  });

  test("a missing optional from is a warning", async () => {
    await writeFile(projectFile(), "version: 1\nfrom: { path: ./missing, optional: true }\ntargets: [claude-code]\n");
    const { smialfile, warnings } = await resolveSmialfile(projectFile(), home);
    expect(smialfile.targets).toEqual(["claude-code"]);
    expect(warnings).toEqual([`${projectFile()}: from: ${join(project, "missing")} not found; continuing without inheritance`]);
  });

  test("chained from is an error", async () => {
    const issues = await errorOf(resolveWith("version: 1\nfrom: ./other\n", "version: 1\nfrom: ~/.smial/Smialfile\ntargets: [claude-code]\n"));
    expect(issues).toEqual([`${userFile()}: from: chained inheritance is not supported (only one level)`]);
  });

  test("relative paths of the parent are resolved from the parent folder", async () => {
    await mkdir(join(home, ".smial", "skills", "a"), { recursive: true });
    await writeFile(join(home, ".smial", "skills", "a", "SKILL.md"), "");
    await mkdir(join(project, "skills", "b"), { recursive: true });
    await writeFile(join(project, "skills", "b", "SKILL.md"), "");
    const { smialfile } = await resolveWith(
      "version: 1\ninstructions: ./AGENTS.md\nskills: [./skills/a]\n",
      "version: 1\nfrom: ~/.smial/Smialfile\ntargets: [claude-code]\nskills: [./skills/b]\n",
    );
    expect(smialfile.instructions).toBe(join(home, ".smial", "AGENTS.md"));
    expect(smialfile.skills).toEqual([join(home, ".smial", "skills", "a"), join(project, "skills", "b")]);
  });

  test("a secret declared in the parent can be referenced by the child", async () => {
    const { smialfile } = await resolveWith(
      "version: 1\nsecrets: [TOKEN]\n",
      'version: 1\nfrom: ~/.smial/Smialfile\ntargets: [claude-code]\nmcp:\n  a: { command: x, env: { T: "${TOKEN}" } }\n',
    );
    expect(smialfile.mcp?.a?.env).toEqual({ T: "${TOKEN}" });
  });
});
