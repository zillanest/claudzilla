#!/usr/bin/env bash
# tests/run.sh against a scratch repo and a stand-in claude.
#   bash tests/run.test.sh
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
. "$REPO/tests/lib.sh"
TMP="$(mktemp -d)"; trap 'rm -rf "${TMP:?}"' EXIT
R="$TMP/repo"; LOG="$TMP/log"; export LOG
mkdir -p "$R/tests" "$R/plugins/a/tests" "$R/plugins/b" "$TMP/bin"
git init -q "$R"; cp "$REPO/tests/run.sh" "$R/tests/" 2>/dev/null
touch "$R/plugins/a/tests/"{x.test.ts,xy.test.ts,z.test.tsx,helper.ts}
printf 'echo "shell suite"; exit 4\n' > "$R/tests/s.test.sh"
# Logs what it was given. HOLD keeps it running until that file exists, LEAVE leaves a process behind.
cat > "$TMP/bin/claude" <<'S'
#!/bin/sh
echo "start $(ls "$3/tests" | tr '\n' ' ')$(ls "$3/..")" | tr '\n' ' ' >> "$LOG"; echo >> "$LOG"
ps -o nice= -p $$ | tr -d " " > "$LOG.nice"
[ -z "${LEAVE:-}" ] || { sleep 60 > /dev/null 2>&1 & echo $! > "$LEAVE"; }
i=0; while [ -n "${HOLD:-}" ] && [ ! -e "$HOLD" ] && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done
echo end >> "$LOG"
exit "${RC:-0}"
S
chmod +x "$TMP/bin/claude"; export PATH="$TMP/bin:$PATH"
run() { bash "$R/tests/run.sh" "$@" > "$TMP/out" 2>&1; }
order() { cut -d' ' -f1 "$LOG" | tr '\n' ' '; }
low=$(($(ps -o nice= -p $$) + 10)); [ $low -le 19 ] || low=19

: > "$LOG"; run plugins/a x z
check_eq "named files: only they and the helpers run, beside the other plugins" "start helper.ts x.test.ts z.test.tsx a b " "$(head -1 "$LOG")"
check_eq "named files: the real folder keeps every test" "helper.ts x.test.ts xy.test.ts z.test.tsx " "$(ls "$R/plugins/a/tests" | tr '\n' ' ')"
check_eq "named files: low priority" $low "$(cat "$LOG.nice")"
RC=3 run plugins/a x; check_eq "named files: the suite's exit code comes back" 3 $?
: > "$LOG"; run plugins/a nope; check_eq "a wrong file name fails" 2 $?
check "a wrong file name is named" grep -q nope "$TMP/out"
run plugins/a 'x*'; check_eq "a wildcard is not a file name" 2 $?
check_eq "a wrong file name runs nothing" "" "$(cat "$LOG")"

: > "$LOG"; RC=3 run plugins/a; check_eq "whole suite: the exit code comes back" 3 $?
check_eq "whole suite: every test runs" "start helper.ts x.test.ts xy.test.ts z.test.tsx a b " "$(head -1 "$LOG")"
check_eq "whole suite: low priority" $low "$(cat "$LOG.nice")"
run tests/s.test.sh; check_eq "shell suite: the exit code comes back" 4 $?
check "shell suite: its output shows" grep -qx "shell suite" "$TMP/out"
run tests/none.test.sh; check_eq "a missing suite fails" 2 $?
: > "$LOG"
for s in plugins tests/run.sh "$R/plugins/a" plugins/../plugins/a; do run "$s" x; check_eq "not a suite: $s" 2 $?; run "$s"; check_eq "not a suite, no names: $s" 2 $?; done
check_eq "a wrong suite runs nothing" "" "$(cat "$LOG")"

# macOS has no flock: suites there run without waiting.
if command -v flock >/dev/null; then
  git -C "$R" -c user.name=t -c user.email=t@t commit -q --allow-empty -m "chore: init"
  git -C "$R" worktree add -q "$TMP/wt" -b wt; cp -R "$R/tests" "$R/plugins" "$TMP/wt/"
  : > "$LOG"; HOLD="$TMP/go1" run plugins/a & wait_for "$LOG"
  bash "$TMP/wt/tests/run.sh" plugins/a > "$TMP/out2" 2>&1 & wait_for "$TMP/out2"
  touch "$TMP/go1"; wait
  check_eq "two whole suites in two worktrees take turns" "start end start end " "$(order)"
  check "the second one says it waits" grep -qi waiting "$TMP/out2"
  : > "$LOG"; HOLD="$TMP/go2" run plugins/a & wait_for "$LOG"
  run plugins/a x; touch "$TMP/go2"; wait
  check_eq "named files do not wait for a whole suite" "start start end end " "$(order)"
  LEAVE="$TMP/left" run plugins/a
  check "a process the suite leaves behind does not keep the lock" flock -n "$R/.git/test-suite.lock" true
  kill "$(cat "$TMP/left")"
fi

summary run
