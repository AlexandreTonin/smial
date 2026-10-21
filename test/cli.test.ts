import { expect, test } from "bun:test";
import { program } from "../src/cli";

test("cli exposes name and version", () => {
  expect(program.name()).toBe("smial");
  expect(program.version()).toBe("0.0.0");
});
