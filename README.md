# smial

Declarative, portable and verifiable environments for AI coding agents.

Website: https://alexandretonin.github.io/smial/ · Latest release: [v1.0.0](https://github.com/AlexandreTonin/smial/releases/latest)

## What it does

An AI coding agent works inside an environment that the developer sets up: instruction files, skills, MCP servers, hooks, permission rules, secrets and the programs and services all of these depend on. Claude Code and Antigravity CLI support the same kinds of items, but each one stores them in its own files, with its own event names, tool names and permission syntax. An environment written for one agent does not carry over to the other agent, to another machine or to a teammate. A configuration can also be valid while the environment is broken: a hook points to a missing script, an MCP server lacks its token, a local service is down.

smial keeps the whole environment in one file, the `Smialfile`, and the `smial` CLI does the rest:

- `smial build` generates the native configuration of each agent. It merges with what is already there, changes only the items it generated, stops on a conflict without writing anything and shows the plan with `--dry-run`.
- Hooks run through `smial hook`, so the same script receives the same input and gives the same answer in both agents, with one failure policy (`on_error`).
- Permissions are translated to the syntax of each agent. A rule without an exact equivalent is left out or made stricter, never wider, and the build reports every item an agent cannot represent.
- `smial doctor` checks the running environment: required programs and their versions, services, the MCP handshake of each server, hook scripts, secrets and generated files edited by hand.
- `smial run` builds, checks and opens the agent with the secrets in its environment. If the check fails, the agent does not open.
- `smial import` writes a Smialfile from an existing Claude Code or Antigravity setup. Anything without a translation goes to a `native` block.

A personal Smialfile (`~/.smial/Smialfile`) holds what applies to every project, and a project Smialfile inherits from it with `from:` (one level).

## Status

The tool is finished. Version 1.0.0 is the final version of the tool built for an undergraduate thesis in Software Engineering (UNIJUÍ, 2026). It supports Claude Code 2.1.314 and Antigravity CLI 1.5.9 on Linux and macOS; `smial doctor` warns when the installed agent has a different version.

## Install

Download the binary for your platform (macOS or Linux, arm64 or x64) from the [latest release](https://github.com/AlexandreTonin/smial/releases/latest):

```sh
curl -fL -o smial "https://github.com/AlexandreTonin/smial/releases/latest/download/smial-$(uname -s | tr A-Z a-z)-$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/')"
chmod +x smial
mkdir -p ~/.local/bin && mv smial ~/.local/bin/   # or any other directory in your PATH
smial --version
```

To build it from source, see [Development](#development).

## Example

`Smialfile` at the root of a project:

```yaml
version: 1
from: ~/.smial/Smialfile        # personal defaults (one level of inheritance)
targets: [claude-code, antigravity]

instructions: ./AGENTS.md
skills: [./skills/commit-changes]
secrets: [DOCS_TOKEN]           # only the name; the value comes from the environment

requires:                       # checked by smial doctor
  node:
    bin: node
    version: ">=20"
    install: brew install node
  postgres:
    bin: postgres
    service:
      health: pg_isready -h localhost
      timeout: 5

mcp:
  docs:
    command: node
    args: [./mcp/docs.js]
    env: { DOCS_TOKEN: "${DOCS_TOKEN}" }

hooks:
  - event: pre_tool
    match: [shell]
    run: ./hooks/guard.sh
    on_error: deny              # a failing hook blocks the action in both agents

permissions:
  allow: ["shell(npm test)", "web(nodejs.org)"]
  ask: ["shell(git push *)"]
  deny: ["read(.env)"]
```

`smial build --dry-run` prints the plan without writing anything. For this file, `smial build` generates:

| | Claude Code | Antigravity CLI |
|---|---|---|
| Instructions | block in `CLAUDE.md` that imports `AGENTS.md` | reads `AGENTS.md` directly |
| Skills | link in `.claude/skills/` | link in `.agents/skills/` |
| MCP servers | `.mcp.json` | `.agents/mcp_config.json` |
| Hooks | `.claude/settings.json` | `.agents/hooks.json` |
| Permissions | `.claude/settings.json` | user level only: rules from the personal Smialfile go to `~/.gemini/antigravity-cli/settings.json`, and the build reports the project rules it cannot apply |

Secrets stay out of the generated files. Claude Code gets the reference `${DOCS_TOKEN}`, and `smial run` passes the value to both agents through the environment.

`smial schema` prints the JSON Schema of the Smialfile, so an editor can complete and validate it.

## Commands

```sh
smial build                  # generate the native configuration of each agent
smial doctor                 # check binaries, services, MCP servers, hooks, secrets and drift
smial run claude-code -- -p  # build, check and open the agent with the secrets in its environment
smial import --from claude-code,antigravity --prefer claude-code   # write a Smialfile from an existing setup
smial schema                 # print the Smialfile JSON Schema
```

`smial hook` is internal: the agents call it to run hook scripts with one input and output format.

## Development

Requires [Bun](https://bun.sh).

```sh
bun install
bun test
bun run typecheck
bun run build   # writes dist/smial
bun run e2e     # end-to-end test in an Ubuntu container (requires Docker)
```

Supported platforms: Linux (Ubuntu) and macOS.

## License

Apache License 2.0. See [LICENSE](LICENSE).
