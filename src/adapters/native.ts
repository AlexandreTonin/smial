import { join } from "node:path";
import { stringify } from "yaml";
import { itemId, type Item, type Loss } from "../items";
import type { Smialfile, Target } from "../smialfile/schema";

type Block = Record<string, unknown>;
type Rule = string | { content: string; [field: string]: unknown };

const isObject = (value: unknown): value is Block => !!value && typeof value === "object" && !Array.isArray(value);

function jsonValue(file: string, path: string[], value: unknown): Item[] {
  if (Array.isArray(value) && value.length) return value.map((entry): Item => ({ kind: "json-entry", file, path, value: entry }));
  return [{ kind: "json", file, path, value }];
}

function jsonItems(file: string, content: Block): Item[] {
  return Object.entries(content).flatMap(([key, value]) =>
    isObject(value) && Object.keys(value).length
      ? Object.entries(value).flatMap(([inner, innerValue]) => jsonValue(file, [key, inner], innerValue))
      : jsonValue(file, [key], value),
  );
}

function ruleText(rule: Rule): string {
  if (typeof rule === "string") return rule.endsWith("\n") ? rule : `${rule}\n`;
  const { content, ...frontmatter } = rule;
  const body = ruleText(content);
  return Object.keys(frontmatter).length ? `---\n${stringify(frontmatter)}---\n\n${body}` : body;
}

export function nativeItems(target: Target, smialfile: Smialfile, files: Record<string, string | undefined>, generated: Item[]): { items: Item[]; losses: Loss[] } {
  const block = (smialfile.native?.[target] ?? {}) as Record<string, Block>;
  const items: Item[] = [];
  const losses: Loss[] = [];
  for (const [key, content] of Object.entries(block)) {
    if (key === "instructions") continue;
    const file = files[key];
    if (!file) {
      losses.push({ target, item: `native.${target}.${key}`, original: JSON.stringify(content), result: "ignored", reason: `${target} has no ${key} file in this scope` });
      continue;
    }
    if (key === "rules") {
      items.push(...Object.entries(content as Record<string, Rule>).map(([name, rule]): Item => ({ kind: "file", file: join(file, name), value: ruleText(rule) })));
      continue;
    }
    items.push(...jsonItems(file, content));
  }
  const overridden = new Set(items.map(itemId));
  return { items: [...generated.filter((item) => !overridden.has(itemId(item))), ...items], losses };
}
