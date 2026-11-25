import type { Env } from "../paths";

export type Status = "ok" | "warn" | "fail";
export type Group = "requires" | "services" | "mcp" | "hooks" | "secrets" | "agents" | "permissions" | "drift";
export type Check = { group: Group; name: string; status: Status; detail: string; fix?: string };
export type Context = { env: Env; environment: NodeJS.ProcessEnv; secrets: Record<string, string> };
