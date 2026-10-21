#!/usr/bin/env bun
import { Command } from "commander";
import pkg from "../package.json";
import { smialfileJsonSchema } from "./smialfile/json-schema";

export const program = new Command()
  .name("smial")
  .description(pkg.description)
  .version(pkg.version);

program
  .command("schema")
  .description("print the Smialfile JSON Schema")
  .action(() => {
    process.stdout.write(smialfileJsonSchema());
  });

if (import.meta.main) {
  await program.parseAsync();
}
