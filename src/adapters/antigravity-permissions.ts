import { expandHome } from "../smialfile/load";

export type List = "allow" | "ask" | "deny";
export type Translation = { rules: string[]; exact: boolean; reason?: string };

const RULE = /^(\w+)\((.+)\)$/;

const broader = (rules: string[], reason: string): Translation => ({ rules, exact: false, reason });

function shell(pattern: string): Translation {
  if (pattern.endsWith(" *")) return { rules: [`command(${pattern.slice(0, -2)})`], exact: true };
  return broader([`command(${pattern})`], "command() matches by word prefix, so it also covers longer commands");
}

function path(pattern: string, home: string): Translation {
  const normalized = expandHome(pattern.replace(/^\.\//, ""), home);
  if (normalized === "*" || normalized === "**") return { rules: ["*"], exact: true };
  if (!normalized.includes("*")) return { rules: [normalized], exact: true };
  const dir = normalized.endsWith("/**") ? normalized.slice(0, -3) : undefined;
  if (dir && !dir.includes("*")) return { rules: [dir], exact: true };
  const prefix = normalized.slice(0, normalized.indexOf("*")).replace(/[^/]*$/, "").replace(/\/$/, "");
  return broader([prefix || "*"], "Antigravity paths have no glob patterns; the rule covers the whole directory");
}

function file(action: "read" | "write", pattern: string, list: List, home: string): Translation {
  const { rules, exact, reason } = path(pattern, home);
  const translated = { rules: rules.map((rule) => `${action}_file(${rule})`), exact, reason };
  if (!exact) return translated;
  if (action === "write" && list === "allow") return broader(translated.rules, "write_file also grants read_file on the same path");
  if (action === "read" && list === "deny") return broader(translated.rules, "denying read_file also blocks write_file on the same path");
  return translated;
}

export function antigravityRule(rule: string, list: List, home: string): Translation {
  const [, action, pattern] = RULE.exec(rule) ?? [];
  switch (action) {
    case "shell":
      return shell(pattern!);
    case "read":
    case "write":
      return file(action, pattern!, list, home);
    case "web":
      return broader(list === "allow" ? [`read_url(${pattern})`] : [`read_url(${pattern})`, `execute_url(${pattern})`], "read_url and execute_url also cover subdomains");
    case "mcp":
      return { rules: [`mcp(${pattern})`], exact: true };
    default:
      throw new Error(`unknown permission action in ${rule}`);
  }
}
