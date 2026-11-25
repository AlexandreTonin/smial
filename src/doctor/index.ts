import { build, type ScopeResult } from "../build";
import { selectScopes, smialfilePath, type Env } from "../paths";
import { resolveSecrets, secretValues } from "../secrets";
import { resolveSmialfile } from "../smialfile/inherit";
import type { McpServer, Smialfile, Target } from "../smialfile/schema";
import { checkHook, checkShim } from "./hooks";
import { checkMcp } from "./mcp";
import { checkNative } from "./native";
import { checkBinary, checkService, versionOf } from "./requires";
import type { Check, Context } from "./types";

export const AGENTS: Record<Target, { bin: string; version: string }> = {
  "claude-code": { bin: "claude", version: "2.1.314" },
  antigravity: { bin: "agy", version: "1.5.9" },
};

export type DoctorOptions = { target?: Target; environment?: NodeJS.ProcessEnv; run?: boolean };
export type DoctorResult = { checks: Check[]; failed: boolean };

async function checkAgent(target: Target, { environment }: Context): Promise<Check> {
  const { bin, version: supported } = AGENTS[target];
  const path = Bun.which(bin, { PATH: environment.PATH ?? "" });
  if (!path) return { group: "agents", name: target, status: "fail", detail: `${bin} not found in PATH` };
  const version = await versionOf(path, environment);
  if (version === supported) return { group: "agents", name: target, status: "ok", detail: `${version} (${path})` };
  return { group: "agents", name: target, status: "warn", detail: `version ${version ?? "unknown"} differs from the supported ${supported}; formats may have changed` };
}

const cited = ({ env, headers }: McpServer) =>
  [...Object.values(env ?? {}), ...Object.values(headers ?? {})].flatMap((value) => [...value.matchAll(/\$\{([A-Z_][A-Z0-9_]*)\}/g)].map((match) => match[1]!));

async function checkSecrets(smialfile: Smialfile, targets: Target[], env: Env, environment: NodeJS.ProcessEnv, run = false): Promise<Check[]> {
  const secrets = await resolveSecrets(smialfile.secrets ?? [], env, environment);
  const checks = secrets.map(({ name, source }): Check =>
    source
      ? { group: "secrets", name, status: "ok", detail: `from ${source}` }
      : { group: "secrets", name, status: "fail", detail: "not defined", fix: `export ${name} or add it to .env or ~/.smial/.env` },
  );
  if (run) return checks;
  const inFiles = new Set(secrets.filter(({ source }) => source && source !== "environment").map(({ name }) => name));
  const dependent = Object.entries(smialfile.mcp ?? {}).map(([name, server]) => ({ name, secrets: cited(server) }));
  const without: [Target, string, string[]][] = [
    ["claude-code", "Claude Code", dependent.filter(({ secrets }) => secrets.some((name) => inFiles.has(name))).map(({ name }) => name)],
    ["antigravity", "Antigravity", dependent.filter(({ secrets }) => secrets.length).map(({ name }) => name)],
  ];
  for (const [target, label, servers] of without) {
    if (!targets.includes(target) || !servers.length) continue;
    checks.push({ group: "secrets", name: target, status: "warn", detail: `opened without \`smial run\`, ${label} starts ${servers.join(", ")} without secrets` });
  }
  return checks;
}

function checkPermissions({ scope, losses }: ScopeResult): Check[] {
  return [...Map.groupBy(losses.filter(({ weaker }) => weaker), ({ target }) => target)].map(([target, weaker]) => ({
    group: "permissions",
    name: `${scope}: ${target}`,
    status: "warn",
    detail: `does not enforce ${weaker.map(({ item, original }) => `${item} ${original}`).join(", ")}`,
    fix: "declare these rules in ~/.smial/Smialfile",
  }));
}

function checkDrift(scopes: ScopeResult[]): Check[] {
  return scopes.flatMap(({ scope, changes }) =>
    changes
      .filter(({ action }) => action !== "unchanged" && action !== "adopt")
      .map(({ action, item, reason }): Check => ({
        group: "drift",
        name: `${scope}: ${item.file}`,
        status: "warn",
        detail: action === "conflict" ? `differs from the last build (${reason})` : `build pending (${action})`,
        fix: action === "conflict" ? "run smial build --force to restore it, or move the change to the Smialfile" : "run smial build",
      })),
  );
}

async function checkScope(smialfile: Smialfile, env: Env, options: DoctorOptions): Promise<Check[]> {
  const environment = options.environment ?? process.env;
  const targets = (smialfile.targets ?? []).filter((target) => !options.target || target === options.target);
  const secrets = secretValues(await resolveSecrets(smialfile.secrets ?? [], env, environment));
  const context: Context = { env, environment, secrets };
  const requires = Object.entries(smialfile.requires ?? {});
  const groups = await Promise.all([
    Promise.all(requires.map(([name, requirement]) => checkBinary(name, requirement, context))),
    Promise.all(requires.map(([name, requirement]) => checkService(name, requirement, context))).then((checks) => checks.flat()),
    Promise.all(Object.entries(smialfile.mcp ?? {}).map(([name, server]) => checkMcp(name, server, context))),
    Promise.all((smialfile.hooks ?? []).map((hook) => checkHook(hook, context))),
    smialfile.hooks?.length ? checkShim(context) : [],
    checkNative(smialfile, targets, context),
    checkSecrets(smialfile, targets, env, environment, options.run),
    Promise.all(targets.map((target) => checkAgent(target, context))),
  ]);
  return groups.flat();
}

export async function doctor(env: Env, options: DoctorOptions = {}): Promise<DoctorResult> {
  const scopes = (await selectScopes(undefined, env)).reverse();
  if (!scopes.length) throw new Error("no Smialfile found in this directory or in ~/.smial");
  const all: Check[] = [];
  for (const scope of scopes) {
    const { smialfile } = await resolveSmialfile(smialfilePath(scope, env), env.home);
    all.push(...(await checkScope(smialfile, env, options)));
  }
  const planned = await build(env, { dryRun: true, target: options.target });
  all.push(...planned.scopes.flatMap(checkPermissions), ...checkDrift(planned.scopes));
  const checks = [...new Map(all.map((check) => [`${check.group}:${check.name}`, check])).values()];
  return { checks, failed: checks.some(({ status }) => status === "fail") };
}
