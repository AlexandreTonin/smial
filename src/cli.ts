#!/usr/bin/env bun
import { Command } from "commander";
import pkg from "../package.json";

export const program = new Command()
  .name("smial")
  .description(pkg.description)
  .version(pkg.version);

if (import.meta.main) {
  await program.parseAsync();
}
