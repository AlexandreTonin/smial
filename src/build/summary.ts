import type { Item } from "../items";
import type { Change } from "./reconcile";
import type { BuildResult } from ".";

const SYMBOLS: Partial<Record<Change["action"], string>> = { create: "+", update: "~", remove: "-", adopt: "=", conflict: "!" };

const visible = (changes: Change[]) => changes.filter(({ action }) => SYMBOLS[action]);

function location(item: Item): string {
  if (item.kind === "json") return item.path.join(".");
  if (item.kind === "json-entry") return `${item.path.join(".")} ${JSON.stringify(item.value)}`;
  if (item.kind === "file") return "whole file";
  return item.kind === "block" ? "smial block" : `link to ${item.value}`;
}

function display(path: string, home: string): string {
  return path.startsWith(`${home}/`) ? `~/${path.slice(home.length + 1)}` : path;
}

export function formatSummary(result: BuildResult, home: string): string {
  const lines: string[] = [];
  for (const { scope, changes, losses, warnings } of result.scopes) {
    lines.push(`${scope}:`);
    const shown = visible(changes);
    if (!shown.length) lines.push("  nothing to do");
    for (const [file, fileChanges] of Map.groupBy(shown, ({ item }) => item.file)) {
      lines.push(`  ${display(file, home)}`);
      for (const { action, item, reason } of fileChanges) {
        const note = action === "adopt" ? "already there; now managed by smial" : reason;
        lines.push(`    ${SYMBOLS[action]} ${location(item)}${note ? ` (${note})` : ""}`);
      }
    }
    if (!losses.length) lines.push("  no losses");
    for (const loss of losses) lines.push(`  loss: ${loss.target} ${loss.item} ${JSON.stringify(loss.original)}: ${loss.result} (${loss.reason})`);
    for (const [target, weaker] of Map.groupBy(losses.filter(({ weaker }) => weaker), ({ target }) => target)) {
      lines.push(`  warning: ${target} does not enforce ${weaker.length} of the deny and ask rules; its environment is less restrictive than the Smialfile`);
    }
    for (const warning of warnings) lines.push(`  warning: ${warning}`);
  }
  if (result.conflicts.length) {
    const hint = result.conflicts.some(({ resolve }) => resolve) ? " (use --force to overwrite)" : "";
    lines.push(`conflicts found; nothing was written${hint}`);
  }
  else if (!result.written) lines.push("dry run; nothing was written");
  return `${lines.join("\n")}\n`;
}

export function summaryJson(result: BuildResult): string {
  const scopes = result.scopes.map(({ scope, changes, losses, warnings }) => ({
    scope,
    changes: visible(changes).map(({ action, item, reason }) => ({ action, ...item, ...(reason && { reason }) })),
    losses,
    warnings,
  }));
  return `${JSON.stringify({ written: result.written, conflicts: result.conflicts.length, scopes }, null, 2)}\n`;
}
