import { join } from "node:path";
import { stringify } from "yaml";
import type { Item, Loss } from "../items";
import type { Smialfile, Target } from "../smialfile/schema";

type Block = Record<string, unknown>;
type Rule = string | { content: string; [field: string]: unknown };

const isObject = (value: unknown): value is Block => !!value && typeof value === "object" && !Array.isArray(value);

function jsonItems(file: string, content: Block): Item[] {
  return Object.entries(content).flatMap(([key, value]): Item[] =>
    isObject(value) && Object.keys(value).length
      ? Object.entries(value).map(([inner, innerValue]) => ({ kind: "json", file, path: [key, inner], value: innerValue }))
      : [{ kind: "json", file, path: [key], value }],
  );
}

function ruleText(rule: Rule): string {
  if (typeof rule === "string") return rule.endsWith("\n") ? rule : `${rule}\n`;
  const { content, ...frontmatter } = rule;
  const body = ruleText(content);
  return Object.keys(frontmatter).length ? `---\n${stringify(frontmatter)}---\n\n${body}` : body;
}

const overlaps = (a: string[], b: string[]) => a.slice(0, b.length).every((key, index) => key === b[index]) || b.slice(0, a.length).every((key, index) => key === a[index]);

function checkOverlap(target: Target, key: string, items: Item[], generated: Item[]): void {
  for (const item of items) {
    if (item.kind !== "json") continue;
    const clash = generated.find((other) => (other.kind === "json" || other.kind === "json-entry") && other.file === item.file && overlaps(other.path, item.path));
    if (clash) throw new Error(`native.${target}.${key}.${item.path.join(".")} overlaps an item that smial generates; declare it in the portable field instead`);
  }
}

export function nativeItems(target: Target, smialfile: Smialfile, files: Record<string, string | undefined>, generated: Item[]): { items: Item[]; losses: Loss[] } {
  const block = (smialfile.native?.[target] ?? {}) as Record<string, Block>;
  const items: Item[] = [];
  const losses: Loss[] = [];
  for (const [key, content] of Object.entries(block)) {
    const file = files[key];
    if (!file) {
      losses.push({ target, item: `native.${target}.${key}`, original: JSON.stringify(content), result: "ignored", reason: `${target} has no ${key} file in this scope` });
      continue;
    }
    if (key === "rules") {
      items.push(...Object.entries(content as Record<string, Rule>).map(([name, rule]): Item => ({ kind: "file", file: join(file, name), value: ruleText(rule) })));
      continue;
    }
    const entries = jsonItems(file, content);
    checkOverlap(target, key, entries, generated);
    items.push(...entries);
  }
  return { items, losses };
}
