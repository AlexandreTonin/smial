import { createHash } from "node:crypto";

export type Item =
  | { kind: "block"; file: string; value: string }
  | { kind: "link"; file: string; value: string }
  | { kind: "file"; file: string; value: string }
  | { kind: "json"; file: string; path: string[]; value: unknown }
  | { kind: "json-entry"; file: string; path: string[]; value: unknown };

// weaker: a deny or ask rule that the generated environment does not enforce.
export type Loss = { target: string; item: string; original: string; result: string; reason: string; weaker?: true };

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, v]) => `${JSON.stringify(key)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function hashOf(value: unknown): string {
  return createHash("sha256").update(stableStringify(value)).digest("hex");
}

export function itemId(item: Item): string {
  if (item.kind === "json") return `json:${item.file}#${item.path.join("/")}`;
  if (item.kind === "json-entry") return `json-entry:${item.file}#${item.path.join("/")}=${stableStringify(item.value)}`;
  return `${item.kind}:${item.file}`;
}
