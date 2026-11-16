import { z } from "zod";

export const TARGETS = ["claude-code", "antigravity"] as const;
export const HOOK_EVENTS = ["session_start", "pre_tool", "post_tool", "stop"] as const;
export const HOOK_ACTIONS = ["shell", "read", "write", "edit", "search", "web", "mcp"] as const;
export const PERMISSION_ACTIONS = ["shell", "read", "write", "web", "mcp"] as const;

const secretName = z.string().regex(/^[A-Z_][A-Z0-9_]*$/, "must match [A-Z_][A-Z0-9_]*");
const stringMap = z.record(z.string(), z.string());
const jsonObject = z.record(z.string(), z.unknown());
export const permissionRule = z
  .string()
  .regex(new RegExp(`^(${PERMISSION_ACTIONS.join("|")})\\(.+\\)$`), `must be action(pattern) with action in ${PERMISSION_ACTIONS.join(", ")}`)
  .refine((rule) => !rule.startsWith("shell(") || !rule.slice(6, -1).replace(/ \*$/, "").includes("*"), "shell patterns only accept * at the end, after a space")
  .refine((rule) => !rule.startsWith("mcp(") || /^mcp\([^/()]+\/[^/()]+\)$/.test(rule), "mcp patterns must be server/tool or server/*");
const permissionList = z.array(permissionRule);
const rules = z
  .record(z.string(), z.union([z.string(), z.looseObject({ content: z.string() })]))
  .refine((r) => Object.keys(r).every((name) => /^[\w.-]+\.md$/.test(name)), "rule names must be file names ending in .md");

const requirement = z.strictObject({
  bin: z.string().min(1),
  version: z.string().optional(),
  install: z.string().optional(),
  service: z
    .strictObject({
      health: z.string().min(1),
      timeout: z.number().positive().optional(),
    })
    .optional(),
});

const mcpServer = z
  .strictObject({
    command: z.string().min(1).optional(),
    args: z.array(z.string()).optional(),
    env: stringMap.optional(),
    cwd: z.string().optional(),
    url: z.url().optional(),
    headers: stringMap.optional(),
  })
  .refine((s) => (s.command === undefined) !== (s.url === undefined), "must define either command (stdio) or url (remote)")
  .refine((s) => s.url === undefined || (s.args ?? s.env ?? s.cwd) === undefined, "args, env and cwd are only valid with command")
  .refine((s) => s.command === undefined || s.headers === undefined, "headers are only valid with url");

const hook = z
  .strictObject({
    event: z.enum(HOOK_EVENTS),
    match: z.array(z.enum([...HOOK_ACTIONS, "*"])).optional(),
    run: z.string().min(1),
    timeout: z.number().positive().optional(),
    on_error: z.enum(["allow", "deny"]).optional(),
  })
  .refine((h) => h.match === undefined || h.event === "pre_tool" || h.event === "post_tool", {
    message: "match is only valid for pre_tool and post_tool",
    path: ["match"],
  });

export const smialfileSchema = z.strictObject({
  version: z.literal(1),
  from: z.union([z.string().min(1), z.strictObject({ path: z.string().min(1), optional: z.boolean().optional() })]).optional(),
  targets: z.array(z.enum(TARGETS)).min(1).optional(),
  instructions: z.string().min(1).optional(),
  skills: z.array(z.string().min(1)).optional(),
  secrets: z.array(secretName).optional(),
  requires: z.record(z.string(), requirement).optional(),
  mcp: z.record(z.string(), mcpServer).optional(),
  hooks: z.array(hook).optional(),
  permissions: z
    .strictObject({ allow: permissionList.optional(), ask: permissionList.optional(), deny: permissionList.optional() })
    .optional(),
  native: z
    .strictObject({
      "claude-code": z.strictObject({ instructions: z.string().min(1).optional(), settings: jsonObject.optional(), mcp: jsonObject.optional(), rules: rules.optional() }).optional(),
      antigravity: z
        .strictObject({ instructions: z.string().min(1).optional(), hooks: jsonObject.optional(), mcp: jsonObject.optional(), settings: jsonObject.optional(), rules: rules.optional() })
        .optional(),
    })
    .optional(),
});

export type Smialfile = z.infer<typeof smialfileSchema>;
export type Target = (typeof TARGETS)[number];
export type McpServer = NonNullable<Smialfile["mcp"]>[string];
