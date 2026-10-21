import { z } from "zod";
import { smialfileSchema } from "./schema";

export function smialfileJsonSchema(): string {
  return `${JSON.stringify({ title: "Smialfile", ...z.toJSONSchema(smialfileSchema) }, null, 2)}\n`;
}
