import { describe, expect, test } from "bun:test";
import { hashOf, itemId, type Item } from "../src/items";
import type { Manifest } from "../src/build/manifest";
import { forced, reconcile } from "../src/build/reconcile";

const item = (value: unknown): Item => ({ kind: "json", file: "/f.json", path: ["a"], value });

function manifestWith(recorded: unknown): Manifest {
  const entry = item(recorded);
  return { version: 1, items: { [itemId(entry)]: { item: entry, hash: hashOf(recorded) } } };
}

const empty: Manifest = { version: 1, items: {} };
const disk = (value: unknown) => async () => value;

async function actionOf(desired: Item[], manifest: Manifest, current: unknown) {
  const [change] = await reconcile(desired, manifest, disk(current));
  return { action: change!.action, reason: change!.reason };
}

describe("reconcile decision table (architecture, section 4.1)", () => {
  test.each([
    ["desired, not in manifest, absent on disk", [item(1)], empty, undefined, "create", undefined],
    ["desired, not in manifest, same value on disk", [item(1)], empty, 1, "adopt", undefined],
    ["desired, not in manifest, other value on disk", [item(1)], empty, 9, "conflict", "exists and was not created by smial"],
    ["desired, in manifest, disk as recorded, new value", [item(2)], manifestWith(1), 1, "update", undefined],
    ["desired, in manifest, disk already as desired", [item(1)], manifestWith(1), 1, "unchanged", undefined],
    ["desired, in manifest, disk edited", [item(2)], manifestWith(1), 9, "conflict", "edited manually"],
    ["desired, in manifest, disk removed", [item(1)], manifestWith(1), undefined, "conflict", "removed manually"],
    ["not desired, in manifest, disk as recorded", [], manifestWith(1), 1, "remove", undefined],
    ["not desired, in manifest, already absent", [], manifestWith(1), undefined, "remove", undefined],
    ["not desired, in manifest, disk edited", [], manifestWith(1), 9, "conflict", "edited manually"],
  ])("%s", async (_, desired, manifest, current, action, reason) => {
    expect(await actionOf(desired as Item[], manifest as Manifest, current)).toEqual({ action: action as string, reason: reason as string | undefined });
  });

  test("items neither desired nor in the manifest are not touched", async () => {
    expect(await reconcile([], empty, disk(1))).toEqual([]);
  });

  test("--force turns conflicts into the pending action", async () => {
    const [edited] = await reconcile([item(2)], manifestWith(1), disk(9));
    const [stale] = await reconcile([], manifestWith(1), disk(9));
    expect(forced(edited!).action).toBe("update");
    expect(forced(stale!).action).toBe("remove");
  });
});
