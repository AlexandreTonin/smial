import { lstat, readFile, readlink } from "node:fs/promises";
import { hashOf, type Item } from "../items";
import { getAt, readJson } from "./json-file";
import { readBlock } from "./markdown";
import { DIRECTORY } from "./reconcile";

const NOT_A_LINK = { notALink: true };

export async function readCurrent(item: Item): Promise<unknown> {
  switch (item.kind) {
    case "block": {
      const content = await readFile(item.file, "utf8").catch(() => undefined);
      return content === undefined ? undefined : readBlock(content);
    }
    case "file":
      return readFile(item.file, "utf8").catch(() => undefined);
    case "link": {
      const stat = await lstat(item.file).catch(() => undefined);
      if (!stat) return undefined;
      if (stat.isDirectory()) return DIRECTORY;
      return stat.isSymbolicLink() ? readlink(item.file) : NOT_A_LINK;
    }
    case "json":
      return getAt(await readJson(item.file), item.path);
    case "json-entry": {
      const list = getAt(await readJson(item.file), item.path);
      const wanted = hashOf(item.value);
      return Array.isArray(list) && list.some((entry) => hashOf(entry) === wanted) ? item.value : undefined;
    }
  }
}
