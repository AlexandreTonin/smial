import type { Item, Loss } from "../items";
import type { Env, Scope } from "../paths";
import type { Smialfile, Target } from "../smialfile/schema";
import { claudeCode } from "./claude-code";

export type Adapter = (smialfile: Smialfile, scope: Scope, env: Env) => { items: Item[]; losses: Loss[] };

export const adapters: Partial<Record<Target, Adapter>> = { "claude-code": claudeCode };
