import { spawn } from "node:child_process";
import { build } from "./build";
import { formatSummary } from "./build/summary";
import { AGENTS, doctor } from "./doctor";
import { formatDoctor } from "./doctor/report";
import { selectScopes, smialfilePath, type Env } from "./paths";
import { resolveSecrets, secretValues } from "./secrets";
import { resolveSmialfile } from "./smialfile/inherit";
import type { Target } from "./smialfile/schema";

export type RunOptions = { force?: boolean; args?: string[]; environment?: NodeJS.ProcessEnv; log?: (text: string) => void };

async function declaredSecrets(env: Env): Promise<string[]> {
  const names: string[] = [];
  for (const scope of await selectScopes(undefined, env)) {
    names.push(...((await resolveSmialfile(smialfilePath(scope, env), env.home)).smialfile.secrets ?? []));
  }
  return [...new Set(names)];
}

function open(bin: string, args: string[], cwd: string, environment: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, env: environment, stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

export async function run(target: Target, env: Env, { force, args = [], environment = process.env, log = (text) => process.stderr.write(text) }: RunOptions = {}): Promise<number> {
  const built = await build(env);
  if (built.conflicts.length) {
    log(formatSummary(built, env.home));
    if (!force) return 1;
  }
  const checked = await doctor(env, { target, environment, run: true });
  if (checked.failed || checked.checks.some(({ status }) => status === "warn")) log(formatDoctor(checked));
  if (checked.failed && !force) {
    log(`doctor found failures; ${target} was not opened (use --force to open anyway)\n`);
    return 1;
  }
  const bin = Bun.which(AGENTS[target].bin, { PATH: environment.PATH ?? "" });
  if (!bin) throw new Error(`${AGENTS[target].bin} not found in PATH`);
  const secrets = secretValues(await resolveSecrets(await declaredSecrets(env), env, environment));
  return open(bin, args, env.project, { ...environment, ...secrets });
}
