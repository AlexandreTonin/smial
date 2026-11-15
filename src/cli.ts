#!/usr/bin/env bun
import { Argument, Command, Option } from "commander";
import { homedir } from "node:os";
import pkg from "../package.json";
import { build, type BuildOptions } from "./build";
import { formatSummary, summaryJson } from "./build/summary";
import { runHook } from "./hooks/shim";
import type { HookEvent, ToolAction } from "./hooks/tools";
import { SCOPES } from "./paths";
import { smialfileJsonSchema } from "./smialfile/json-schema";
import { HOOK_EVENTS, TARGETS } from "./smialfile/schema";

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
  .command("doctor")
  .description("check that the environment works: binaries, services, MCP servers, hooks and secrets")
  .option("--json", "print the report as JSON")
  .action(async (options: { json?: boolean }) => {
    const { doctor } = await import("./doctor");
    const { doctorJson, formatDoctor } = await import("./doctor/report");
    const result = await doctor({ home: homedir(), project: process.cwd() });
    process.stdout.write(options.json ? doctorJson(result) : formatDoctor(result), () => process.exit(result.failed ? 1 : 0));
  });

program
  .command("run")
  .description("build, check the environment and open the agent with the secrets in its environment")
  .addArgument(new Argument("<agent>").choices(TARGETS))
  .argument("[args...]", "arguments passed to the agent (after --)")
  .option("--force", "open the agent even when doctor finds failures")
  .action(async (agent, args: string[], options: { force?: boolean }) => {
    const { run } = await import("./run");
    process.exit(await run(agent, { home: homedir(), project: process.cwd() }, { ...options, args }));
  });

program
  .command("hook")
  .description("run a hook script with the canonical protocol (called by the agents)")
  .addArgument(new Argument("<agent>").choices(TARGETS))
  .addArgument(new Argument("<event>").choices(HOOK_EVENTS))
  .argument("<run>", "command that reads the canonical input")
  .option("--match <actions>", "comma-separated tool actions")
  .option("--timeout <seconds>", "script timeout", Number, 30)
  .addOption(new Option("--on-error <decision>", "decision when the script fails").choices(["allow", "deny"]).default("allow"))
  .action(async (agent, event: HookEvent, run: string, options: { match?: string; timeout: number; onError: "allow" | "deny" }) => {
    const match = options.match?.split(",") as ToolAction[] | undefined;
    const response = await runHook(agent, event, run, { ...options, match }, await Bun.stdin.text());
    process.stdout.write(JSON.stringify(response), () => process.exit(0));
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
