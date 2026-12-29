#!/usr/bin/env bash
# Shows that the checks fail when they should. Plants things only in a temp copy
# and pushes only to a temp bare repo. Tests the last commit, not uncommitted edits.
# Needs gitleaks, and the pre-push hook this clone already uses (git config core.hooksPath).
set -uo pipefail

src=$(cd "$(dirname "$0")/.." && pwd)

echo "node $(node -v)"
node -e 'const [a, b] = process.versions.node.split("."); process.exit(a > 22 || (a == 22 && b >= 12) ? 0 : 1)' ||
  { echo "Node 22.12 or newer is needed (see .nvmrc)"; exit 2; }
hooks=$(git -C "$src" config core.hooksPath) && [ -x "$hooks/pre-push" ] ||
  { echo "this clone has no pre-push hook in core.hooksPath"; exit 2; }

command -v gitleaks >/dev/null || { echo "gitleaks is needed (brew install gitleaks)"; exit 2; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git clone -q "$src" "$tmp/copy" || exit 2
cd "$tmp/copy" || exit 2
git config core.hooksPath "$hooks"
git config user.name "Made Up"
git config user.email "made-up@users.noreply.github.com"
echo "testing commit $(git rev-parse --short HEAD)"

failed=0
pass() { echo "PASS: $1"; }
fail() { echo "FAIL: $1"; failed=1; }
# Built at run time, so this file never holds anything that looks like a key.
# Random, because gitleaks skips a repeated letter.
fake_key="ghp_$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 36)"

echo; echo "== 1. fresh copy installs from the lockfile, builds and passes every check"
# A failure below only proves something if the untouched copy passes first.
clean=no
if npm ci --no-audit --no-fund && npm run build && npm test && npm run check 2>&1 | tee "$tmp/clean.log" &&
  npm audit --omit=dev; then
  clean=yes
  pass "install, build, test, check and audit"
else
  fail "install, build, test, check or audit"
fi

echo; echo "== 2. a planted failing test fails the check command"
mkdir -p src
printf "import { expect, test } from 'vitest'\ntest('planted', () => expect(1).toBe(2))\n" >src/planted.test.ts
npm run check >"$tmp/test.log" 2>&1
code=$?
grep -E 'planted|expected|Tests ' "$tmp/test.log" | head -8
if [ $clean = yes ] && [ $code -ne 0 ] && grep -q 'planted.test.ts' "$tmp/test.log"; then
  pass "check exited $code because of the planted test"
else
  fail "clean copy passed=$clean, planted exit=$code"
fi
rm src/planted.test.ts

echo; echo "== 3a. a planted fake key is stopped by the check command"
echo "export const key = '$fake_key'" >src/planted.ts
npm run check >"$tmp/key.log" 2>&1
code=$?
grep -E 'possible|key scan' "$tmp/key.log" | head -4
if [ $clean = yes ] && [ $code -ne 0 ] && grep -q 'possible GitHub token in src/planted.ts' "$tmp/key.log"; then
  pass "check exited $code because of the planted key"
else
  fail "clean copy passed=$clean, planted exit=$code"
fi
rm src/planted.ts

echo; echo "== 3b. a planted fake key is stopped by the pre-push hook"
git init -q --bare "$tmp/remote.git"
git remote add scratch "$tmp/remote.git"
if git push -q scratch HEAD:refs/heads/clean; then
  echo "clean push to the bare repo went through"
  mkdir -p src
  echo "export const key = '$fake_key'" >src/planted.ts
  git add src/planted.ts && git commit -qm "Planted fake value"
  git push scratch HEAD:refs/heads/planted >"$tmp/push.log" 2>&1
  code=$?
  cat "$tmp/push.log"
  if [ $code -ne 0 ] && grep -q '^BLOCKED: secret (ghp_ token)' "$tmp/push.log" &&
    ! git --git-dir="$tmp/remote.git" rev-parse -q --verify refs/heads/planted >/dev/null; then
    pass "push exited $code and nothing reached the bare repo"
  else
    fail "planted push exit=$code"
  fi
else
  fail "the clean push was refused, so the planted push proves nothing"
fi

echo; echo "== 3c. a key committed and then deleted still fails the check command"
mkdir -p src
echo "export const key = '$fake_key'" >src/planted.ts
git add src/planted.ts && git commit -qm "Planted fake value" --allow-empty
git rm -q src/planted.ts && git commit -qm "Remove planted value"
npm run check >"$tmp/history.log" 2>&1
code=$?
grep 'possible' "$tmp/history.log"
if [ $clean = yes ] && [ $code -ne 0 ] && grep -q 'possible GitHub token in commit history' "$tmp/history.log"; then
  pass "check exited $code because of the deleted key"
else
  fail "clean copy passed=$clean, planted exit=$code"
fi
gitleaks git --redact --no-banner --verbose . >"$tmp/leaks.log" 2>&1
code=$?
grep -E '^(RuleID|File):|leaks found' "$tmp/leaks.log"
if [ $clean = yes ] && [ $code -ne 0 ] && grep -q 'src/planted.ts' "$tmp/leaks.log"; then
  pass "gitleaks on its own exited $code because of the deleted key"
else
  fail "clean copy passed=$clean, gitleaks exit=$code"
fi

# The planted history would fail every later check, so start again from the clean commit.
git reset -q --hard origin/HEAD

# $1 = what was planted, $2 = text of the file, $3 = text the output must hold
planted_file_fails() {
  mkdir -p src
  printf '%b' "$2" >src/planted.ts
  # Colour codes would split the text searched for. pipefail keeps the check's exit code.
  npm run check 2>&1 | sed $'s/\x1b\\[[0-9;]*m//g' >"$tmp/plant.log"
  code=$?
  grep -E 'planted|Found' "$tmp/plant.log" | head -4
  if [ $clean = yes ] && [ $code -ne 0 ] && grep -q "$3" "$tmp/plant.log"; then
    pass "check exited $code because of the $1"
  else
    fail "$1: clean copy passed=$clean, planted exit=$code"
  fi
  rm src/planted.ts
}

echo; echo "== 4. a badly formatted file fails the check command"
planted_file_fails "badly formatted file" 'export const   a = "x";\n' 'src/planted.ts format'

echo; echo "== 5. a lint error fails the check command"
planted_file_fails "lint error" 'export function stop() {\n  debugger\n}\n' 'lint/suspicious/noDebugger'

echo
[ $failed -eq 0 ] && echo "ALL PASS" || echo "FAILED"
exit $failed
