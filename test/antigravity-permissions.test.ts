import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { antigravityRule, type List } from "../src/adapters/antigravity-permissions";
import { build } from "../src/build";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const HOME = "/home/dev";

const cases: [List, string, string[], boolean][] = [
  ["allow", "shell(npm run *)", ["command(npm run)"], true],
  ["allow", "shell(git status)", ["command(git status)"], false],
  ["deny", "shell(rm -rf *)", ["command(rm -rf)"], true],
  ["deny", "shell(git push)", ["command(git push)"], false],
  ["allow", "read(./src)", ["read_file(src)"], true],
  ["allow", "read(./src/**)", ["read_file(src)"], true],
  ["allow", "read(~/notes/**)", ["read_file(/home/dev/notes)"], true],
  ["allow", "read(**)", ["read_file(*)"], true],
  ["allow", "read(./src/*.ts)", ["read_file(src)"], false],
  ["deny", "read(./config/*/secrets)", ["read_file(config)"], false],
  ["deny", "read(*.pem)", ["read_file(*)"], false],
  ["deny", "read(./.env)", ["read_file(.env)"], false],
  ["ask", "read(./.env)", ["read_file(.env)"], true],
  ["allow", "write(./docs/**)", ["write_file(docs)"], false],
  ["deny", "write(./docs/**)", ["write_file(docs)"], true],
  ["allow", "web(example.com)", ["read_url(example.com)"], false],
  ["deny", "web(example.com)", ["read_url(example.com)", "execute_url(example.com)"], false],
  ["allow", "mcp(docs/search)", ["mcp(docs/search)"], true],
  ["deny", "mcp(danger/*)", ["mcp(danger/*)"], true],
];

describe("H12 permission translation is never more permissive", () => {
  test.each(cases)("%s %s", (list, rule, rules, exact) => {
    expect(antigravityRule(rule, list, HOME)).toMatchObject({ rules, exact });
  });

  test("user scope writes exact rules, omits inexact allows and widens inexact denies", async () => {
    await sandbox.write(join(env.home, ".gemini", "antigravity-cli", "settings.json"), JSON.stringify({ theme: "dark", permissions: { deny: ["command(curl)"] } }));
    await sandbox.write(
      join(env.home, ".smial", "Smialfile"),
      'version: 1\ntargets: [antigravity]\npermissions:\n  allow: ["shell(npm run *)", "shell(git status)"]\n  ask: ["shell(git push *)"]\n  deny: ["shell(git push)", "web(x.com)"]\n',
    );
    const result = await build(env, { scope: "user" });
    const settings = JSON.parse(await readFile(join(env.home, ".gemini", "antigravity-cli", "settings.json"), "utf8"));
    expect(settings).toEqual({
      theme: "dark",
      permissions: {
        allow: ["command(npm run)"],
        ask: ["command(git push)"],
        deny: ["command(curl)", "command(git push)", "read_url(x.com)", "execute_url(x.com)"],
      },
    });
    expect(result.scopes[0]!.losses.map(({ item, original, result }) => `${item} ${original} ${result}`)).toEqual([
      "permissions.allow[1] shell(git status) omitted",
      "permissions.deny[0] shell(git push) approximated: command(git push)",
      "permissions.deny[1] web(x.com) approximated: read_url(x.com), execute_url(x.com)",
    ]);
  });

  test("project scope permissions are reported as unsupported", async () => {
    await sandbox.write(join(env.project, "Smialfile"), 'version: 1\ntargets: [antigravity]\npermissions:\n  deny: ["shell(rm -rf *)"]\n');
    const result = await build(env, { scope: "project" });
    expect(result.scopes[0]!.changes).toEqual([]);
    expect(result.scopes[0]!.losses).toEqual([
      {
        target: "antigravity",
        item: "permissions.deny[0]",
        original: "shell(rm -rf *)",
        result: "ignored",
        reason: "Antigravity has no project-level permissions file; declare the rule in the user Smialfile",
        weaker: true,
      },
    ]);
  });

  test("a lost deny is announced and an allow is not", async () => {
    await sandbox.write(join(env.project, "Smialfile"), 'version: 1\ntargets: [antigravity]\npermissions:\n  allow: ["shell(ls *)"]\n  deny: ["shell(rm -rf *)", "read(./.env)"]\n');
    const { stdout } = sandbox.cli("build");
    expect(stdout).toContain("warning: antigravity does not enforce 2 of the deny and ask rules; its environment is less restrictive than the Smialfile");
    await sandbox.write(join(env.project, "Smialfile"), 'version: 1\ntargets: [antigravity]\npermissions:\n  allow: ["shell(ls *)"]\n');
    expect(sandbox.cli("build").stdout).not.toContain("does not enforce");
  });

  test("a rule inherited from the user Smialfile is enforced by the user scope and is not lost", async () => {
    await sandbox.write(join(env.home, ".smial", "Smialfile"), 'version: 1\ntargets: [antigravity]\npermissions:\n  deny: ["shell(rm -rf *)"]\n');
    await sandbox.write(join(env.project, "Smialfile"), 'version: 1\nfrom: ~/.smial/Smialfile\npermissions:\n  deny: ["shell(dd *)"]\n');
    const { scopes } = await build(env);
    expect(scopes.find(({ scope }) => scope === "project")!.losses.map(({ original }) => original)).toEqual(["shell(dd *)"]);
    const settings = JSON.parse(await readFile(join(env.home, ".gemini", "antigravity-cli", "settings.json"), "utf8"));
    expect(settings.permissions.deny).toEqual(["command(rm -rf)"]);
  });
});
