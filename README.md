# smial

Declarative, portable and verifiable environments for AI coding agents.

A `Smialfile` describes an agent environment once: instructions, skills, MCP servers, hooks, permissions, secrets and runtime dependencies. The `smial` CLI builds the native configuration of each agent (Claude Code and Antigravity), checks that the environment actually works and runs the agent.

Status: under development (undergraduate thesis, UNIJUÍ, 2026).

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
