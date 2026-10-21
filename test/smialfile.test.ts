import { describe, expect, test } from "bun:test";
import { SmialfileError } from "../src/smialfile/errors";
import { parseSmialfile } from "../src/smialfile/load";
import { validateFinal } from "../src/smialfile/validate";

const FILE = "/project/Smialfile";
const HOME = "/home/dev";

function issues(text: string): string[] {
  try {
    validateFinal(parseSmialfile(text, FILE, HOME), FILE);
    return [];
  } catch (error) {
    if (error instanceof SmialfileError) return error.issues;
    throw error;
  }
}

const valid = `
version: 1
targets: [claude-code]
instructions: ./AGENTS.md
skills: [./skills/commit, ~/skills/review]
secrets: [DOCS_TOKEN]
mcp:
  docs:
    command: node
    args: [./index.js]
    env: { DOCS_TOKEN: "\${DOCS_TOKEN}" }
  search:
    url: https://example.com/mcp
    headers: { Authorization: "Bearer \${DOCS_TOKEN}" }
hooks:
  - event: pre_tool
    match: [shell]
    run: ./hooks/guard.sh
permissions:
  allow: ["shell(npm run *)"]
  deny: ["read(./.env)"]
`;

describe("H01 validate the Smialfile", () => {
  test("a valid Smialfile passes without messages", () => {
    expect(issues(valid)).toEqual([]);
  });

  test("relative and home paths are resolved", () => {
    const smialfile = parseSmialfile(valid, FILE, HOME);
    expect(smialfile.instructions).toBe("/project/AGENTS.md");
    expect(smialfile.skills).toEqual(["/project/skills/commit", "/home/dev/skills/review"]);
  });

  test("an unknown field reports file, field path and suggestion", () => {
    expect(issues("version: 1\ntargets: [claude-code]\nskill: [./a]\n")).toEqual([
      "/project/Smialfile: unknown field `skill`; did you mean `skills`?",
    ]);
  });

  test("an unknown nested field reports the full path", () => {
    expect(issues("version: 1\ntargets: [claude-code]\nmcp:\n  docs:\n    command: node\n    arg: [x]\n")).toEqual([
      "/project/Smialfile: unknown field `mcp.docs.arg`; did you mean `mcp.docs.args`?",
    ]);
  });

  test("an unknown field without a close match has no suggestion", () => {
    expect(issues("version: 1\ntargets: [claude-code]\nbanana: 1\n")).toEqual(["/project/Smialfile: unknown field `banana`"]);
  });

  test("a secret reference not declared in secrets is an error", () => {
    expect(issues('version: 1\ntargets: [claude-code]\nmcp:\n  docs:\n    command: node\n    env: { T: "${TOKEN}" }\n')).toEqual([
      "/project/Smialfile: mcp.docs: ${TOKEN} is not declared in secrets",
    ]);
  });

  test("missing version is an error", () => {
    expect(issues("targets: [claude-code]\n")).toEqual(["/project/Smialfile: version: Invalid input: expected 1"]);
  });

  test("version other than 1 is an error", () => {
    expect(issues("version: 2\ntargets: [claude-code]\n")).toEqual(["/project/Smialfile: version: Invalid input: expected 1"]);
  });

  test("targets are required in the final file", () => {
    expect(issues("version: 1\n")).toEqual(["/project/Smialfile: targets: required (directly or through from)"]);
  });

  test("an mcp server needs exactly one of command or url", () => {
    expect(issues("version: 1\ntargets: [claude-code]\nmcp:\n  docs: {}\n")).toEqual([
      "/project/Smialfile: mcp.docs: must define either command (stdio) or url (remote)",
    ]);
  });

  test("match is only valid for tool events", () => {
    expect(issues("version: 1\ntargets: [claude-code]\nhooks:\n  - event: stop\n    match: [shell]\n    run: x\n")).toEqual([
      "/project/Smialfile: hooks[0].match: match is only valid for pre_tool and post_tool",
    ]);
  });

  test("a malformed permission rule is an error", () => {
    expect(issues('version: 1\ntargets: [claude-code]\npermissions:\n  allow: ["Bash(ls)"]\n')).toEqual([
      "/project/Smialfile: permissions.allow[0]: must be action(pattern) with action in shell, read, write, web, mcp",
    ]);
  });

  test("invalid YAML is an error", () => {
    expect(issues("version: [1\n")[0]).toStartWith("/project/Smialfile: ");
  });
});
