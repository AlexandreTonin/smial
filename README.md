# smial

Declarative, portable and verifiable environments for AI coding agents.

A `Smialfile` describes an agent environment once: instructions, skills, MCP servers, hooks, permissions, secrets and runtime dependencies. The `smial` CLI builds the native configuration of each agent (Claude Code and Antigravity), checks that the environment actually works and runs the agent.

Status: under development (undergraduate thesis, UNIJUÍ, 2026).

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
bun run build
bun run e2e   # end-to-end test in an Ubuntu container (requires Docker)
```

Supported platforms: Linux (Ubuntu) and macOS.

## License

Apache License 2.0. See [LICENSE](LICENSE).
