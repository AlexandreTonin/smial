import { stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { execute, shell } from "../exec";
import { parseOutput } from "../hooks/shim";
import { isToolEvent, matchOf, type Hook } from "../hooks/tools";
import type { Check, Context } from "./types";

async function executable(run: string, { env, environment }: Context): Promise<string | undefined> {
  const word = /^'([^']+)'|^(\S+)/.exec(run);
  const first = word?.[1] ?? word?.[2] ?? run;
  if (!first.includes("/")) {
    const found = await execute("sh", ["-c", 'command -v "$1"', "sh", first], { seconds: 5, env: environment, stderr: "ignore" });
    return found.failure ? `${first} not found in PATH` : undefined;
  }
  const path = isAbsolute(first) ? first : resolve(env.project, first);
  const mode = await stat(path).then(({ mode }) => mode, () => undefined);
  if (mode === undefined) return `${path} not found`;
  return mode & 0o111 ? undefined : `${path} is not executable`;
}

export async function checkHook(hook: Hook, context: Context): Promise<Check> {
  const name = `${hook.event}: ${hook.run}`;
  const missing = await executable(hook.run, context);
  if (missing) return { group: "hooks", name, status: "fail", detail: missing, ...(missing.endsWith("not executable") && { fix: "make it executable with chmod +x" }) };
  const input = {
    version: 1,
    event: hook.event,
    harness: "doctor",
    dry_run: true,
    session_id: null,
    project_dir: context.env.project,
    ...(isToolEvent(hook.event) && { tool: { action: matchOf(hook)?.[0] ?? "shell", name: null, command: null, path: null } }),
    raw: {},
  };
  const seconds = Math.min(hook.timeout ?? 30, 10);
  const result = await shell(hook.run, { cwd: context.env.project, input: JSON.stringify(input), seconds, env: context.environment, stderr: "ignore" });
  if (result.failure) return { group: "hooks", name, status: "fail", detail: `dry run ${result.failure}` };
  const output = parseOutput(result.stdout);
  if (!output) return { group: "hooks", name, status: "fail", detail: "dry run wrote output that is not a valid canonical response" };
  return { group: "hooks", name, status: "ok", detail: `dry run answered ${output.decision}` };
}
