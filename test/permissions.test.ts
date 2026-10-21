import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "../src/build";
import { SmialfileError } from "../src/smialfile/errors";
import { parseSmialfile } from "../src/smialfile/load";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const smialfile = `version: 1
targets: [claude-code]
permissions:
  allow: ["shell(npm run *)", "shell(git status)", "read(./src/**)", "web(example.com)", "mcp(docs/search)"]
  ask: ["shell(git push *)", "write(./docs/**)"]
  deny: ["shell(rm -rf *)", "read(./.env)", "mcp(danger/*)"]
`;

describe("H07 permissions in Claude Code", () => {
  test("each canonical action is translated as in the specification table (golden file)", async () => {
    await sandbox.write(join(env.project, "Smialfile"), smialfile);
    await build(env, { scope: "project" });
    expect(await readFile(join(env.project, ".claude", "settings.json"), "utf8")).toBe(
      await readFile(join(import.meta.dir, "golden", "settings.permissions.json"), "utf8"),
    );
  });

  test("manual rules and other settings are kept and generated rules are appended", async () => {
    await sandbox.write(join(env.project, ".claude", "settings.json"), JSON.stringify({ model: "x", permissions: { deny: ["Bash(curl *)"] } }));
    await sandbox.write(join(env.project, "Smialfile"), 'version: 1\ntargets: [claude-code]\npermissions:\n  deny: ["shell(rm -rf *)"]\n');
    await build(env, { scope: "project" });
    const settings = JSON.parse(await readFile(join(env.project, ".claude", "settings.json"), "utf8"));
    expect(settings).toEqual({ model: "x", permissions: { deny: ["Bash(curl *)", "Bash(rm -rf *)"] } });
  });

  test("removing a rule from the Smialfile removes only that rule", async () => {
    await sandbox.write(join(env.project, ".claude", "settings.json"), JSON.stringify({ permissions: { deny: ["Bash(curl *)"] } }));
    await sandbox.write(join(env.project, "Smialfile"), 'version: 1\ntargets: [claude-code]\npermissions:\n  deny: ["shell(rm -rf *)", "read(./.env)"]\n');
    await build(env, { scope: "project" });
    await sandbox.write(join(env.project, "Smialfile"), 'version: 1\ntargets: [claude-code]\npermissions:\n  deny: ["read(./.env)"]\n');
    await build(env, { scope: "project" });
    const settings = JSON.parse(await readFile(join(env.project, ".claude", "settings.json"), "utf8"));
    expect(settings.permissions.deny).toEqual(["Bash(curl *)", "Read(./.env)"]);
  });

  test.each([
    ["shell(rm * -rf)", "shell patterns only accept * at the end, after a space"],
    ["shell(npm run*)", "shell patterns only accept * at the end, after a space"],
    ["mcp(docs)", "mcp patterns must be server/tool or server/*"],
  ])("%s is rejected", (rule, message) => {
    const error = (() => {
      try {
        parseSmialfile(`version: 1\npermissions:\n  allow: ["${rule}"]\n`, "/p/Smialfile");
      } catch (e) {
        return e as SmialfileError;
      }
    })();
    expect(error?.issues).toEqual([`/p/Smialfile: permissions.allow[0]: ${message}`]);
  });
});
