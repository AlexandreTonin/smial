import { readFile } from "node:fs/promises";

export type JsonObject = Record<string, unknown>;

export async function readJson(file: string): Promise<JsonObject | undefined> {
  const text = await readFile(file, "utf8").catch(() => undefined);
  if (text === undefined || !text.trim()) return undefined;
  try {
    return JSON.parse(text) as JsonObject;
  } catch {
    throw new Error(`${file}: invalid JSON; fix or remove the file before building`);
  }
}

export function formatJson(value: JsonObject): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function getAt(root: JsonObject | undefined, path: string[]): unknown {
  return path.reduce<unknown>((node, key) => (node && typeof node === "object" ? (node as JsonObject)[key] : undefined), root);
}

function parentOf(root: JsonObject, path: string[]): JsonObject {
  return path.slice(0, -1).reduce<JsonObject>((node, key) => {
    if (!node[key] || typeof node[key] !== "object" || Array.isArray(node[key])) node[key] = {};
    return node[key] as JsonObject;
  }, root);
}

export function setAt(root: JsonObject, path: string[], value: unknown): void {
  parentOf(root, path)[path.at(-1)!] = value;
}

export function deleteAt(root: JsonObject, path: string[]): void {
  const parent = getAt(root, path.slice(0, -1));
  if (parent && typeof parent === "object") delete (parent as JsonObject)[path.at(-1)!];
}
