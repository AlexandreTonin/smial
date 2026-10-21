import { expect, test } from "bun:test";
import { smialfileJsonSchema } from "../src/smialfile/json-schema";

test("H02 smial schema prints a draft 2020-12 JSON Schema with the top-level fields", () => {
  const proc = Bun.spawnSync(["bun", "src/cli.ts", "schema"]);
  const schema = JSON.parse(proc.stdout.toString());
  expect(proc.exitCode).toBe(0);
  expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
  expect(Object.keys(schema.properties)).toEqual([
    "version", "from", "targets", "instructions", "skills", "secrets", "requires", "mcp", "hooks", "permissions", "native",
  ]);
  expect(schema.additionalProperties).toBe(false);
  expect(schema.required).toEqual(["version"]);
});

test("H02 the schema is generated from the Zod definition", () => {
  expect(JSON.parse(smialfileJsonSchema()).properties.targets.items.enum).toEqual(["claude-code", "antigravity"]);
});
