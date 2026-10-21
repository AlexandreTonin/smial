import type { z } from "zod";

type Def = { type: string; shape?: Record<string, z.ZodType>; innerType?: z.ZodType; valueType?: z.ZodType; element?: z.ZodType; options?: z.ZodType[] };

const defOf = (schema: z.ZodType): Def => schema._zod.def as unknown as Def;

function objectKeys(schema: z.ZodType): string[] {
  const def = defOf(schema);
  if (def.type === "object") return Object.keys(def.shape ?? {});
  if (def.type === "optional" && def.innerType) return objectKeys(def.innerType);
  if (def.type === "union") return (def.options ?? []).flatMap(objectKeys);
  return [];
}

function child(schema: z.ZodType, key: PropertyKey): z.ZodType | undefined {
  const def = defOf(schema);
  if (def.type === "optional" && def.innerType) return child(def.innerType, key);
  if (def.type === "object") return def.shape?.[String(key)];
  if (def.type === "record") return def.valueType;
  if (def.type === "array") return def.element;
  if (def.type === "union") return (def.options ?? []).map((option) => child(option, key)).find(Boolean);
  return undefined;
}

export function keysAt(schema: z.ZodType, path: PropertyKey[]): string[] {
  let current: z.ZodType | undefined = schema;
  for (const key of path) current = current && child(current, key);
  return current ? objectKeys(current) : [];
}
