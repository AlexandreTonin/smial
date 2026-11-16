import { afterEach, describe, expect, test } from "bun:test";
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import { build } from "../src/build";
import { doctor } from "../src/doctor";
import { formatDoctor } from "../src/doctor/report";
import type { Check } from "../src/doctor/types";
import { useSandbox } from "./helpers/sandbox";

const sandbox = useSandbox();
const { env } = sandbox;

const environment = () => ({ PATH: `${join(env.home, "bin")}:${process.env.PATH}`, HOME: env.home });

async function bin(name: string, script: string): Promise<void> {
  await chmod(await sandbox.write(join(env.home, "bin", name), `#!/bin/sh\n${script}\n`), 0o755);
}

async function check(smialfile: string, extra: Record<string, string> = {}): Promise<Check[]> {
  await sandbox.write(join(env.project, "Smialfile"), `version: 1\ntargets: [claude-code]\n${smialfile}`);
  await bin("claude", "echo '2.1.300 (Claude Code)'");
  return (await doctor(env, { environment: { ...environment(), ...extra } })).checks;
}

const of = (checks: Check[], group: string) => checks.filter((item) => item.group === group).map(({ name, status, detail }) => `${status} ${name}: ${detail}`);

const servers: { stop: () => void }[] = [];
afterEach(() => servers.splice(0).forEach((server) => server.stop()));

function serve(handler: (request: Request) => Response | Promise<Response>): string {
  const server = Bun.serve({ port: 0, fetch: handler });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

describe("H17 binaries and versions", () => {
  test("found, out of range, missing and unrecognizable versions are told apart", async () => {
    await bin("good", "echo good version 2.4.1");
    await bin("old", "echo v1.9");
    await bin("odd", "echo hello");
    const checks = await check(
      'requires:\n  good: { bin: good, version: ">=2.0" }\n  old: { bin: old, version: ">=2.0", install: "brew install old" }\n  odd: { bin: odd, version: ">=1" }\n  gone: { bin: gone-xyz, install: "cargo install gone" }\n  plain: { bin: good }\n',
    );
    expect(of(checks, "requires")).toEqual([
      `ok good: 2.4.1 (${join(env.home, "bin", "good")})`,
      `fail old: version 1.9.0 does not satisfy >=2.0 (${join(env.home, "bin", "old")})`,
      `warn odd: ${join(env.home, "bin", "odd")}: \`odd --version\` printed no recognizable version (wanted >=1)`,
      "fail gone: gone-xyz not found in PATH",
      `ok plain: ${join(env.home, "bin", "good")}`,
    ]);
    expect(checks.find(({ name }) => name === "gone")!.fix).toBe("install with: cargo install gone");
  });
});

describe("H18 services", () => {
  test("HTTP 2xx passes, other statuses and refused connections fail with the reason", async () => {
    const up = serve(() => new Response("ok"));
    const broken = serve(() => new Response("no", { status: 503 }));
    const checks = await check(
      `requires:\n  up: { bin: sh, service: { health: "${up}/health" } }\n  broken: { bin: sh, service: { health: "${broken}/health" } }\n  down: { bin: sh, service: { health: "http://127.0.0.1:9/health" } }\n`,
    );
    expect(of(checks, "services")).toEqual([
      `ok up: ${up}/health`,
      `fail broken: ${broken}/health: HTTP 503`,
      "fail down: http://127.0.0.1:9/health: connection failed",
    ]);
  });

  test("a command health check passes with exit code 0", async () => {
    const checks = await check('requires:\n  yes: { bin: sh, service: { health: "true" } }\n  no: { bin: sh, service: { health: "exit 4" } }\n');
    expect(of(checks, "services")).toEqual(["ok yes: true", "fail no: exit 4: exited with code 4"]);
  });

  test("the timeout is respected", async () => {
    const slow = serve(() => Bun.sleep(5000).then(() => new Response("late")));
    const started = Date.now();
    const checks = await check(
      `requires:\n  slow: { bin: sh, service: { health: "${slow}/health", timeout: 0.3 } }\n  hung: { bin: sh, service: { health: "sleep 10", timeout: 0.3 } }\n`,
    );
    expect(of(checks, "services")).toEqual([`fail slow: ${slow}/health: timed out after 0.3s`, "fail hung: sleep 10: timed out after 0.3s"]);
    expect(Date.now() - started).toBeLessThan(4000);
  });
});

describe("H19 MCP servers", () => {
  const fixture = join(import.meta.dir, "fixtures", "mcp", "server.ts");

  test("a stdio server completes the handshake with the secrets in its environment", async () => {
    const checks = await check(`secrets: [DOCS_TOKEN]\nmcp:\n  docs:\n    command: bun\n    args: ["${fixture}"]\n    env: { REQUIRED_TOKEN: "\${DOCS_TOKEN}" }\n`, {
      DOCS_TOKEN: "s3cret",
    });
    expect(of(checks, "mcp")).toEqual(["ok docs: fixture 1.2.3"]);
  });

  test("a server that fails to start or never answers is reported without hanging", async () => {
    const started = Date.now();
    await sandbox.write(join(env.project, "Smialfile"), `version: 1\ntargets: [claude-code]\nmcp:\n  crash: { command: bun, args: ["${fixture}"] }\n  mute: { command: sleep, args: ["30"] }\n`);
    const { checkMcp } = await import("../src/doctor/mcp");
    const context = { env, environment: environment(), secrets: {} };
    const crash = await checkMcp("crash", { command: "bun", args: [fixture] }, context, 2);
    const mute = await checkMcp("mute", { command: "sleep", args: ["30"] }, context, 0.5);
    expect(crash.status).toBe("fail");
    expect(mute).toMatchObject({ status: "fail", detail: "no response to initialize after 0.5s" });
    expect(Date.now() - started).toBeLessThan(5000);
  });

  test("a remote server completes the handshake over HTTP with its headers", async () => {
    const url = serve(async (request) => {
      if (request.method !== "POST") return new Response(null, { status: 405 });
      if (request.headers.get("authorization") !== "Bearer s3cret") return new Response(null, { status: 401 });
      const message = await request.json();
      if (message.method !== "initialize") return new Response(null, { status: 202 });
      const result = { protocolVersion: message.params.protocolVersion, capabilities: {}, serverInfo: { name: "remote", version: "0.1.0" } };
      return Response.json({ jsonrpc: "2.0", id: message.id, result });
    });
    const checks = await check(`secrets: [DOCS_TOKEN]\nmcp:\n  search:\n    url: ${url}/mcp\n    headers: { Authorization: "Bearer \${DOCS_TOKEN}" }\n`, { DOCS_TOKEN: "s3cret" });
    expect(of(checks, "mcp")).toEqual(["ok search: remote 0.1.0"]);
    const denied = await check(`secrets: [DOCS_TOKEN]\nmcp:\n  search:\n    url: ${url}/mcp\n    headers: { Authorization: "Bearer \${DOCS_TOKEN}" }\n`, { DOCS_TOKEN: "wrong" });
    expect(denied.find(({ group }) => group === "mcp")!.status).toBe("fail");
  });
});

describe("H20 hooks", () => {
  test("missing, non-executable, failing and valid scripts are told apart", async () => {
    await chmod(await sandbox.write(join(env.project, "hooks", "ok.sh"), '#!/bin/sh\ngrep -q \'"dry_run":true\' && echo \'{"decision":"pass"}\'\n'), 0o755);
    await sandbox.write(join(env.project, "hooks", "plain.sh"), "#!/bin/sh\n");
    await chmod(await sandbox.write(join(env.project, "hooks", "noisy.sh"), "#!/bin/sh\necho not json\n"), 0o755);
    const checks = await check(
      "hooks:\n  - { event: pre_tool, match: [shell], run: ./hooks/ok.sh }\n  - { event: stop, run: ./hooks/plain.sh }\n  - { event: stop, run: ./hooks/noisy.sh }\n  - { event: stop, run: ./hooks/gone.sh }\n  - { event: stop, run: gone-xyz --flag }\n  - { event: post_tool, run: \"exit 2\" }\n",
    );
    const dir = join(env.project, "hooks");
    expect(of(checks, "hooks")).toEqual([
      `ok pre_tool: ${dir}/ok.sh: dry run answered pass`,
      `fail stop: ${dir}/plain.sh: ${dir}/plain.sh is not executable`,
      `fail stop: ${dir}/noisy.sh: dry run wrote output that is not a valid canonical response`,
      `fail stop: ${dir}/gone.sh: ${dir}/gone.sh not found`,
      "fail stop: gone-xyz --flag: gone-xyz not found in PATH",
      "fail post_tool: exit 2: dry run exited with code 2",
    ]);
  });
});

describe("H21 secrets", () => {
  test("each secret is searched in the environment, the project .env and ~/.smial/.env, and the value is never shown", async () => {
    await sandbox.write(join(env.project, ".env"), "FROM_PROJECT=project-value\nFROM_ENV=shadowed\n");
    await sandbox.write(join(env.home, ".smial", ".env"), 'FROM_USER="user-value"\nFROM_PROJECT=shadowed\n');
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code]\nsecrets: [FROM_ENV, FROM_PROJECT, FROM_USER, MISSING]\n");
    await bin("claude", "echo 2.1.300");
    const result = await doctor(env, { environment: { ...environment(), FROM_ENV: "env-value" } });
    expect(of(result.checks, "secrets")).toEqual([
      "ok FROM_ENV: from environment",
      "ok FROM_PROJECT: from .env",
      "ok FROM_USER: from ~/.smial/.env",
      "fail MISSING: not defined",
    ]);
    expect(result.failed).toBe(true);
    const report = formatDoctor(result);
    for (const value of ["env-value", "project-value", "user-value"]) expect(report).not.toContain(value);
  });

  test("with the antigravity target, opening the agent without smial run is warned", async () => {
    await sandbox.write(
      join(env.project, "Smialfile"),
      'version: 1\ntargets: [antigravity]\nsecrets: [T]\nmcp:\n  docs: { command: "true", env: { T: "${T}" } }\n',
    );
    await bin("agy", "echo 1.2.11");
    const { checks } = await doctor(env, { environment: { ...environment(), T: "x" } });
    expect(of(checks, "secrets")).toEqual(["ok T: from environment", "warn antigravity: opened without `smial run`, Antigravity starts docs without secrets"]);
    const run = await doctor(env, { environment: { ...environment(), T: "x" }, run: true });
    expect(of(run.checks, "secrets")).toEqual(["ok T: from environment"]);
  });
});

describe("H22 drift and agent versions", () => {
  test("an item edited by hand and a pending build are reported as drift", async () => {
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code]\nmcp:\n  a: { command: \"true\" }\n");
    await bin("claude", "echo 2.1.300");
    const pending = await doctor(env, { environment: environment() });
    expect(of(pending.checks, "drift")).toEqual([`warn project: ${join(env.project, ".mcp.json")}: build pending (create)`]);
    await build(env);
    expect(of((await doctor(env, { environment: environment() })).checks, "drift")).toEqual([]);
    await sandbox.write(join(env.project, ".mcp.json"), JSON.stringify({ mcpServers: { a: { type: "stdio", command: "false" } } }));
    const edited = await doctor(env, { environment: environment() });
    expect(of(edited.checks, "drift")).toEqual([`warn project: ${join(env.project, ".mcp.json")}: differs from the last build (edited manually)`]);
  });

  test("an agent in another version is a warning and a missing agent is a failure", async () => {
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code, antigravity]\n");
    await bin("claude", "echo '2.2.0 (Claude Code)'");
    const { checks, failed } = await doctor(env, { environment: { PATH: `${join(env.home, "bin")}:/usr/bin:/bin` } });
    expect(of(checks, "agents")).toEqual([
      "warn claude-code: version 2.2.0 differs from the supported 2.1.300; formats may have changed",
      "fail antigravity: agy not found in PATH",
    ]);
    expect(failed).toBe(true);
  });
});

describe("doctor command", () => {
  test("exits 1 with failures and prints the fix; --json prints the checks", async () => {
    await sandbox.write(join(env.project, "Smialfile"), "version: 1\ntargets: [claude-code]\nsecrets: [MISSING_SECRET_XYZ]\n");
    const text = sandbox.cli("doctor");
    expect(text.code).toBe(1);
    expect(text.stdout).toContain("FAIL  MISSING_SECRET_XYZ: not defined\n        fix: export MISSING_SECRET_XYZ or add it to .env or ~/.smial/.env");
    const json = JSON.parse(sandbox.cli("doctor", "--json").stdout);
    expect(json.failed).toBe(true);
    expect(json.checks.find((item: Check) => item.name === "MISSING_SECRET_XYZ").status).toBe("fail");
  });
});
