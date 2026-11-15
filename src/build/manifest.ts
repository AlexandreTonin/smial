import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Item } from "../items";
import type { Target } from "../smialfile/schema";

export type ManifestEntry = { item: Item; hash: string; target?: Target };
export type Manifest = { version: 1; items: Record<string, ManifestEntry> };

export async function readManifest(file: string): Promise<Manifest> {
  const text = await readFile(file, "utf8").catch(() => undefined);
  return text ? (JSON.parse(text) as Manifest) : { version: 1, items: {} };
}

export async function writeManifest(file: string, manifest: Manifest): Promise<void> {
  const text = `${JSON.stringify(manifest, null, 2)}\n`;
  if ((await readFile(file, "utf8").catch(() => undefined)) === text) return;
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
}
