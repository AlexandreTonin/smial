import { describe, expect, test } from "bun:test";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "../src/build";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const settings = () => join(env.project, ".claude", "settings.json");
const mcpJson = () => join(env.project, ".mcp.json");
const readJson = async (file: string) => JSON.parse(await readFile(file, "utf8"));
const smialfile = (servers: string) => sandbox.write(join(env.project, "Smialfile"), `version: 1\ntargets: [claude-code]\nmcp:\n${servers}`);

describe("H08 update without deleting manual configuration", () => {
  test("new items are created, changed items updated and removed items removed", async () => {
    await smialfile("  a: { command: a1 }\n  b: { command: b1 }\n");
    await build(env, { scope: "project" });
    await smialfile("  a: { command: a2 }\n  c: { command: c1 }\n");
    const result = await build(env, { scope: "project" });
    expect(result.scopes[0]!.changes.map(({ action }) => action).sort()).toEqual(["create", "remove", "update"]);
    expect(Object.keys((await readJson(mcpJson())).mcpServers)).toEqual(["a", "c"]);
    expect((await readJson(mcpJson())).mcpServers.a.command).toBe("a2");
  });

  test("a manual item outside the manifest stays identical", async () => {
    const manual = { command: "manual", args: ["--x"] };
    await sandbox.write(mcpJson(), JSON.stringify({ mcpServers: { manual } }));
    await smialfile("  a: { command: a1 }\n");
    await build(env, { scope: "project" });
    await smialfile("  a: { command: a2 }\n");
    await build(env, { scope: "project" });
    expect((await readJson(mcpJson())).mcpServers.manual).toEqual(manual);
  });

  test("a generated item edited manually is a conflict and is not overwritten", async () => {
    await smialfile("  a: { command: a1 }\n");
    await build(env, { scope: "project" });
    const edited = await readJson(mcpJson());
    edited.mcpServers.a.command = "edited";
    await sandbox.write(mcpJson(), JSON.stringify(edited));
    await smialfile("  a: { command: a2 }\n");
    const result = sandbox.cli("build", "--scope", "project");
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("conflict");
    expect(result.stdout).toContain("edited manually");
    expect((await readJson(mcpJson())).mcpServers.a.command).toBe("edited");
  });

  test("with --force the edited item is overwritten", async () => {
    await smialfile("  a: { command: a1 }\n");
    await build(env, { scope: "project" });
    await sandbox.write(mcpJson(), JSON.stringify({ mcpServers: { a: { command: "edited" } } }));
    await smialfile("  a: { command: a2 }\n");
    expect(sandbox.cli("build", "--scope", "project", "--force").code).toBe(0);
    expect((await readJson(mcpJson())).mcpServers.a.command).toBe("a2");
  });

  test("a conflict in one file leaves every other file untouched", async () => {
    await sandbox.write(join(env.project, "Smialfile"), 'version: 1\ntargets: [claude-code]\nmcp:\n  a: { command: a1 }\npermissions:\n  deny: ["shell(rm -rf *)"]\n');
    await build(env, { scope: "project" });
    await sandbox.write(mcpJson(), JSON.stringify({ mcpServers: { a: { command: "edited" } } }));
    const before = await readFile(settings(), "utf8");
    await sandbox.write(join(env.project, "Smialfile"), 'version: 1\ntargets: [claude-code]\nmcp:\n  a: { command: a2 }\npermissions:\n  deny: ["read(./.env)"]\n');
    const result = await build(env, { scope: "project" });
    expect(result.written).toBe(false);
    expect(await readFile(settings(), "utf8")).toBe(before);
  });

  test("the manifest lives in ~/.smial/state and never inside the repository", async () => {
    await smialfile("  a: { command: a1 }\n");
    await build(env, { scope: "project" });
    expect((await readdir(join(env.home, ".smial", "state"))).length).toBe(1);
    expect((await readdir(env.project, { recursive: true })).sort()).toEqual([".mcp.json", "Smialfile"]);
  });
});
