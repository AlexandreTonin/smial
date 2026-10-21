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
targets: [claude-code]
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
YAML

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
! grep -rq leaked-value "$HOME" --exclude=first.txt || fail "secret value written to disk"

before=$(find "$HOME" -type f -newer /tmp/first.txt | wc -l)
smial build | tee /tmp/second.txt
check /tmp/second.txt "nothing to do"
after=$(find "$HOME" -type f -newer /tmp/first.txt | wc -l)
[ "$before" = "$after" ] || fail "second build modified files"

smial build --scope user | tee /tmp/user.txt
check "$HOME/.claude/settings.json" '"Bash(rm -rf *)"'
[ "$(readlink "$HOME/.claude/skills/review")" = "$HOME/.smial/skills/review" ] || fail "user skill link"

echo "skill: [x]" >> "$project/Smialfile"
if smial build 2>/tmp/error.txt; then fail "invalid Smialfile accepted"; fi
check /tmp/error.txt "did you mean \`skills\`?"

echo "E2E OK"
