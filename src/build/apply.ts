import { lstat, mkdir, readFile, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { hashOf, type Item } from "../items";
import { deleteAt, formatJson, getAt, readJson, setAt, type JsonObject } from "./json-file";
import { removeBlock, writeBlock } from "./markdown";
import type { Change } from "./reconcile";

type Edit = { item: Item; remove: boolean };

async function writeIfChanged(file: string, before: string | undefined, after: string): Promise<void> {
  if (after === before) return;
  if (!after) return before === undefined ? undefined : rm(file, { force: true });
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, after);
}

async function applyMarkdown(file: string, edits: Edit[]): Promise<void> {
  const before = await readFile(file, "utf8").catch(() => undefined);
  const after = edits.reduce(
    (content, { item, remove }) => (remove ? removeBlock(content) : writeBlock(content, item.value as string)),
    before ?? "",
  );
  await writeIfChanged(file, before, after);
}

function editJson(root: JsonObject, { item, remove }: Edit): void {
  if (item.kind === "json") return remove ? deleteAt(root, item.path) : setAt(root, item.path, item.value);
  if (item.kind !== "json-entry") return;
  const list = getAt(root, item.path);
  const entries = Array.isArray(list) ? list : [];
  const others = entries.filter((entry) => hashOf(entry) !== hashOf(item.value));
  if (remove && !others.length) return deleteAt(root, item.path);
  setAt(root, item.path, remove ? others : others.length === entries.length ? [...entries, item.value] : entries);
}

async function applyJson(file: string, edits: Edit[]): Promise<void> {
  const original = await readJson(file);
  const root = structuredClone(original ?? {});
  edits.forEach((edit) => editJson(root, edit));
  await writeIfChanged(file, original && formatJson(original), formatJson(root));
}

async function applyLink({ item, remove }: Edit): Promise<void> {
  const current = await lstat(item.file).catch(() => undefined);
  if (current && !current.isSymbolicLink()) return;
  if (current) await unlink(item.file);
  if (remove) return;
  await mkdir(dirname(item.file), { recursive: true });
  await symlink(item.value as string, item.file);
}

async function applyFile({ item, remove }: Edit): Promise<void> {
  if (remove) return rm(item.file, { force: true });
  await mkdir(dirname(item.file), { recursive: true });
  await writeFile(item.file, item.value as string);
}

const isWhole = (item: Item) => item.kind === "link" || item.kind === "file";

export async function apply(changes: Change[]): Promise<void> {
  const edits = changes
    .filter((change) => change.action === "create" || change.action === "update" || change.action === "remove")
    .map((change) => ({ item: change.item, remove: change.action === "remove" }));
  const byFile = Map.groupBy(edits.filter(({ item }) => !isWhole(item)), ({ item }) => item.file);
  for (const [file, fileEdits] of byFile) {
    await (fileEdits[0]!.item.kind === "block" ? applyMarkdown(file, fileEdits) : applyJson(file, fileEdits));
  }
  for (const edit of edits.filter(({ item }) => isWhole(item))) await (edit.item.kind === "link" ? applyLink(edit) : applyFile(edit));
}
