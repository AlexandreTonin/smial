#!/usr/bin/env bun
import { Command, Option } from "commander";
import { homedir } from "node:os";
import pkg from "../package.json";
import { build, type BuildOptions } from "./build";
import { formatSummary, summaryJson } from "./build/summary";
import { SCOPES } from "./paths";
import { smialfileJsonSchema } from "./smialfile/json-schema";
import { TARGETS } from "./smialfile/schema";

export const program = new Command()
  .name("smial")
  .description(pkg.description)
  .version(pkg.version);

program
  .command("build")
  .description("generate the native configuration of each agent")
  .addOption(new Option("--scope <scope>", "build only one scope").choices(SCOPES))
  .addOption(new Option("--target <agent>", "build only one agent").choices(TARGETS))
  .option("--force", "overwrite items edited manually")
  .option("--dry-run", "show the changes without writing")
  .option("--json", "print the summary as JSON")
  .action(async (options: BuildOptions & { json?: boolean }) => {
    const home = homedir();
    const result = await build({ home, project: process.cwd() }, options);
    process.stdout.write(options.json ? summaryJson(result) : formatSummary(result, home));
    if (result.conflicts.length) process.exitCode = 1;
  });

program
  .command("schema")
  .description("print the Smialfile JSON Schema")
  .action(() => {
    process.stdout.write(smialfileJsonSchema());
  });

if (import.meta.main) {
  await program.parseAsync().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
