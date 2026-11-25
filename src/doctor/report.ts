import type { Check, Group } from "./types";
import type { DoctorResult } from ".";

const GROUPS: Group[] = ["requires", "services", "mcp", "hooks", "secrets", "agents", "permissions", "drift"];
const LABELS = { ok: "ok  ", warn: "warn", fail: "FAIL" };

const count = (checks: Check[], status: Check["status"]) => checks.filter((check) => check.status === status).length;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function formatDoctor({ checks }: DoctorResult): string {
  const lines: string[] = [];
  for (const group of GROUPS) {
    const members = checks.filter((check) => check.group === group);
    if (!members.length) continue;
    lines.push(`${group}:`);
    for (const { name, status, detail, fix } of members) {
      lines.push(`  ${LABELS[status]}  ${name}: ${detail}`);
      if (fix && status !== "ok") lines.push(`        fix: ${fix}`);
    }
  }
  lines.push(`${plural(count(checks, "ok"), "check")} passed, ${plural(count(checks, "warn"), "warning")}, ${plural(count(checks, "fail"), "failure")}`);
  return `${lines.join("\n")}\n`;
}

export const doctorJson = (result: DoctorResult) => `${JSON.stringify(result, null, 2)}\n`;
