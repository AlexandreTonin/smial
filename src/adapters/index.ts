import type { Item, Loss } from "../items";
import type { Env, Scope } from "../paths";
import type { Smialfile, Target } from "../smialfile/schema";
import { antigravity } from "./antigravity";
import { claudeCode } from "./claude-code";

export type Adapter = (smialfile: Smialfile, scope: Scope, env: Env) => { items: Item[]; losses: Loss[] };

export const adapters: Record<Target, Adapter> = { "claude-code": claudeCode, antigravity };
