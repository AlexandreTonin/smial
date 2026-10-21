import type { Item } from "../items";
import type { BuildResult } from ".";

function label(item: Item): string {
  if (item.kind === "json") return `${item.file} ${item.path.join(".")}`;
  if (item.kind === "json-entry") return `${item.file} ${item.path.join(".")} ${JSON.stringify(item.value)}`;
  return item.file;
}

export function formatSummary(result: BuildResult): string {
  const lines: string[] = [];
  for (const { scope, changes, warnings } of result.scopes) {
    lines.push(`${scope}:`);
    const visible = changes.filter(({ action }) => action !== "unchanged" && action !== "adopt");
    if (!visible.length) lines.push("  nothing to do");
    for (const change of visible) lines.push(`  ${change.action.padEnd(8)} ${label(change.item)}${change.reason ? ` (${change.reason})` : ""}`);
    for (const warning of warnings) lines.push(`  warning: ${warning}`);
  }
  if (result.conflicts.length) lines.push("conflicts found; nothing was written (use --force to overwrite)");
  return `${lines.join("\n")}\n`;
}

