import { execute, shell } from "../exec";
import type { Smialfile } from "../smialfile/schema";
import type { Check, Context } from "./types";

type Requirement = NonNullable<Smialfile["requires"]>[string];

const VERSION = /(\d+)\.(\d+)(?:\.(\d+))?/;

export async function versionOf(path: string, environment: NodeJS.ProcessEnv): Promise<string | undefined> {
  const { stdout } = await execute(path, ["--version"], { seconds: 5, env: environment, stderr: "merge" });
  const match = VERSION.exec(stdout);
  return match ? `${match[1]}.${match[2]}.${match[3] ?? "0"}` : undefined;
}

export async function checkBinary(name: string, { bin, version: range, install }: Requirement, { environment }: Context): Promise<Check> {
  const path = Bun.which(bin, { PATH: environment.PATH ?? "" });
  const fix = install && `install with: ${install}`;
  if (!path) return { group: "requires", name, status: "fail", detail: `${bin} not found in PATH`, ...(fix && { fix }) };
  if (!range) return { group: "requires", name, status: "ok", detail: path };
  const version = await versionOf(path, environment);
  if (!version) return { group: "requires", name, status: "warn", detail: `${path}: \`${bin} --version\` printed no recognizable version (wanted ${range})` };
  if (Bun.semver.satisfies(version, range)) return { group: "requires", name, status: "ok", detail: `${version} (${path})` };
  return { group: "requires", name, status: "fail", detail: `version ${version} does not satisfy ${range} (${path})`, ...(fix && { fix }) };
}

async function probe(health: string, seconds: number, { env, environment }: Context): Promise<string | undefined> {
  if (!/^https?:\/\//.test(health)) return (await shell(health, { cwd: env.project, seconds, env: environment, stderr: "ignore" })).failure;
  try {
    const response = await fetch(health, { signal: AbortSignal.timeout(seconds * 1000) });
    return response.ok ? undefined : `HTTP ${response.status}`;
  } catch (error) {
    return error instanceof Error && error.name === "TimeoutError" ? `timed out after ${seconds}s` : "connection failed";
  }
}

export async function checkService(name: string, { service }: Requirement, context: Context): Promise<Check[]> {
  if (!service) return [];
  const failure = await probe(service.health, service.timeout ?? 5, context);
  return [{ group: "services", name, status: failure ? "fail" : "ok", detail: failure ? `${service.health}: ${failure}` : service.health }];
}
