#!/usr/bin/env bash
set -euo pipefail

fail() { echo "FAIL: $*" >&2; exit 1; }
check() { grep -qF -- "$2" "$1" || fail "$1 does not contain: $2"; }

project="$HOME/project"
mkdir -p "$HOME/.smial/skills/review" "$project/skills/commit"
echo "# review" > "$HOME/.smial/skills/review/SKILL.md"
echo "# commit" > "$project/skills/commit/SKILL.md"
echo "# Agents" > "$project/AGENTS.md"
echo "# Manual" > "$project/CLAUDE.md"

cat > "$HOME/.smial/Smialfile" <<'YAML'
version: 1
targets: [claude-code, antigravity]
skills: [./skills/review]
secrets: [DOCS_TOKEN]
permissions:
  deny: ["shell(rm -rf *)"]
YAML

cat > "$project/Smialfile" <<'YAML'
version: 1
from: ~/.smial/Smialfile
instructions: ./AGENTS.md
skills: [./skills/commit]
mcp:
  docs:
    command: node
    args: [./mcp/index.js]
    env: { DOCS_TOKEN: "${DOCS_TOKEN}" }
permissions:
  allow: ["shell(npm test)"]
hooks:
  - event: pre_tool
    match: [shell]
    run: ./guard.sh
YAML

cat > "$project/guard.sh" <<'SH'
#!/bin/sh
if grep -q forbidden; then echo '{"decision":"deny","reason":"forbidden"}'; fi
SH
chmod +x "$project/guard.sh"

cd "$project"
smial --version
DOCS_TOKEN=leaked-value smial build | tee /tmp/first.txt

check "$project/CLAUDE.md" "# Manual"
check "$project/CLAUDE.md" "@AGENTS.md"
[ "$(readlink "$project/.claude/skills/commit")" = "../../skills/commit" ] || fail "commit skill link"
[ "$(readlink "$project/.claude/skills/review")" = "$HOME/.smial/skills/review" ] || fail "inherited skill link"
check "$project/.mcp.json" '"command": "node"'
check "$project/.mcp.json" '"./mcp/index.js"'
check "$project/.mcp.json" '"DOCS_TOKEN": "${DOCS_TOKEN}"'
check "$project/.claude/settings.json" '"Bash(npm test)"'
check "$project/.claude/settings.json" '"Bash(rm -rf *)"'
check "$project/.agents/mcp_config.json" '"command": "node"'
! grep -q DOCS_TOKEN "$project/.agents/mcp_config.json" || fail "secret reference written for Antigravity"
[ "$(readlink "$project/.agents/skills/commit")" = "../../skills/commit" ] || fail "Antigravity skill link"
check "$project/.agents/hooks.json" 'smial hook antigravity pre_tool'
check "$project/.claude/settings.json" 'smial hook claude-code pre_tool'
check /tmp/first.txt 'loss: antigravity permissions.allow[0] "shell(npm test)": ignored'
! grep -rq leaked-value "$HOME" --exclude=first.txt || fail "secret value written to disk"

before=$(find "$HOME" -type f -newer /tmp/first.txt | wc -l)
smial build | tee /tmp/second.txt
check /tmp/second.txt "nothing to do"
after=$(find "$HOME" -type f -newer /tmp/first.txt | wc -l)
[ "$before" = "$after" ] || fail "second build modified files"

smial build --scope user | tee /tmp/user.txt
check "$HOME/.claude/settings.json" '"Bash(rm -rf *)"'
[ "$(readlink "$HOME/.claude/skills/review")" = "$HOME/.smial/skills/review" ] || fail "user skill link"

check "$HOME/.gemini/antigravity-cli/settings.json" '"command(rm -rf)"'

payload='{"toolCall":{"name":"run_command","args":{"CommandLine":"touch forbidden"}},"workspacePaths":["'"$project"'"]}'
echo "$payload" | smial hook antigravity pre_tool --match shell --on-error deny -- 'sh ./guard.sh' > /tmp/hook.txt
check /tmp/hook.txt '{"decision":"deny","reason":"forbidden"}'
echo '{"tool_name":"Bash","tool_input":{"command":"ls"},"cwd":"'"$project"'"}' | smial hook claude-code pre_tool --on-error deny -- 'exit 1' > /tmp/hook.txt
check /tmp/hook.txt '"permissionDecision":"deny"'

mkdir -p "$HOME/bin"
export PATH="$HOME/bin:$PATH"
for agent in "claude 2.1.300" "agy 1.2.11"; do
  set -- $agent
  printf '#!/bin/sh\nif [ "$1" = "--version" ]; then echo %s; exit 0; fi\necho "token=$DOCS_TOKEN args=$*" > "$HOME/%s.txt"\nexit 5\n' "$2" "$1" > "$HOME/bin/$1"
  chmod +x "$HOME/bin/$1"
done

started=$(date +%s)
if smial doctor > /tmp/doctor.txt; then fail "doctor passed with a missing secret and a broken MCP server"; fi
[ $(( $(date +%s) - started )) -lt 30 ] || fail "doctor took more than 30 s"
check /tmp/doctor.txt "FAIL  DOCS_TOKEN: not defined"
check /tmp/doctor.txt "FAIL  docs:"
check /tmp/doctor.txt "/guard.sh: dry run answered pass"
check /tmp/doctor.txt "ok    claude-code: 2.1.300"
check /tmp/doctor.txt "warn  antigravity: opened without \`smial run\`"

if smial run claude-code 2> /tmp/run.txt; then fail "run opened the agent with doctor failures"; fi
[ ! -e "$HOME/claude.txt" ] || fail "agent was opened"
check /tmp/run.txt "claude-code was not opened"
echo "DOCS_TOKEN=from-dotenv" > "$project/.env"
set +e
smial run claude-code --force -- -p hi 2> /dev/null
code=$?
set -e
[ "$code" = 5 ] || fail "run returned $code instead of the agent exit code"
check "$HOME/claude.txt" "token=from-dotenv args=-p hi"

legacy="$HOME/legacy"
mkdir -p "$legacy/.claude"
echo '{"mcpServers":{"docs":{"command":"docs","env":{"API_KEY":"plain-value"}}}}' > "$legacy/.mcp.json"
echo '{"permissions":{"deny":["Bash(rm -rf *)","WebSearch"]},"model":"opus"}' > "$legacy/.claude/settings.json"
(cd "$legacy" && smial import --from claude-code > /tmp/import.txt)
check "$legacy/Smialfile" 'API_KEY: ${API_KEY}'
check "$legacy/Smialfile" "shell(rm -rf *)"
check "$legacy/Smialfile" "WebSearch"
check "$legacy/.env" 'API_KEY="plain-value"'
! grep -q plain-value "$legacy/Smialfile" || fail "secret value written to the Smialfile"
(cd "$legacy" && smial build --force > /dev/null)
check "$legacy/.mcp.json" '"API_KEY": "${API_KEY}"'
check "$legacy/.claude/settings.json" '"WebSearch"'

echo "skill: [x]" >> "$project/Smialfile"
if smial build 2>/tmp/error.txt; then fail "invalid Smialfile accepted"; fi
check /tmp/error.txt "did you mean \`skills\`?"

echo "E2E OK"
