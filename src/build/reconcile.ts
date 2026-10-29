import { hashOf, itemId, type Item } from "../items";
import type { Manifest } from "./manifest";

export type Action = "create" | "update" | "remove" | "adopt" | "unchanged" | "conflict";
export type Change = { action: Action; item: Item; reason?: string; resolve?: "create" | "update" | "remove" };

export type ReadCurrent = (item: Item) => Promise<unknown>;

export const DIRECTORY = { directory: true };

const directoryConflict = (item: Item): Change => ({
  action: "conflict",
  item,
  reason: "is a directory not created by smial; rename or remove it manually",
});

async function forDesired(item: Item, manifest: Manifest, readCurrent: ReadCurrent): Promise<Change> {
  const recorded = manifest.items[itemId(item)];
  const current = await readCurrent(item);
  if (current === DIRECTORY) return directoryConflict(item);
  const wanted = hashOf(item.value);
  if (current !== undefined && hashOf(current) === wanted) return { action: recorded ? "unchanged" : "adopt", item };
  if (!recorded) {
    if (current === undefined) return { action: "create", item };
    return { action: "conflict", item, reason: "exists and was not created by smial", resolve: "create" };
  }
  if (current !== undefined && hashOf(current) === recorded.hash) return { action: "update", item };
  return { action: "conflict", item, reason: current === undefined ? "removed manually" : "edited manually", resolve: current === undefined ? "create" : "update" };
}

async function forStale(item: Item, hash: string, readCurrent: ReadCurrent): Promise<Change> {
  const current = await readCurrent(item);
  if (current === DIRECTORY) return directoryConflict(item);
  if (current === undefined || hashOf(current) === hash) return { action: "remove", item };
  return { action: "conflict", item, reason: "edited manually", resolve: "remove" };
}

export async function reconcile(desired: Item[], manifest: Manifest, readCurrent: ReadCurrent): Promise<Change[]> {
  const ids = new Set(desired.map(itemId));
  const stale = Object.entries(manifest.items).filter(([id]) => !ids.has(id));
  return Promise.all([
    ...desired.map((item) => forDesired(item, manifest, readCurrent)),
    ...stale.map(([, entry]) => forStale(entry.item, entry.hash, readCurrent)),
  ]);
}

export function forced(change: Change): Change {
  return change.action === "conflict" && change.resolve ? { action: change.resolve, item: change.item } : change;
}
