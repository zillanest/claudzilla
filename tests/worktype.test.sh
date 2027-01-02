#!/usr/bin/env bash
# Runs claude/hooks/worktype.mjs and the compact path of experimental.mjs.
. "$(dirname "$0")/lib.sh"
REPO=$(cd "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
export TMPDIR="$TMP" CLAUDE_CONFIG_DIR="$TMP/cfg"
mkdir -p "$TMP/cfg" "$TMP/offcfg"
printf '{"experimental":{"mask":true}}' >"$TMP/cfg/claudzilla.json"
printf '{"experimental":{"mask":false,"steward":false,"baton":false}}' >"$TMP/offcfg/claudzilla.json"
STATE="$TMP/claudzilla-rules-$(id -u)"
SCRIPT="$REPO/claude/hooks/worktype.mjs"
EXP="$REPO/claude/hooks/experimental.mjs"
TEXT=$(cat "$REPO/claude/experimental/mask/investigate.md")
OFFER='mask: this is an investigation, and no mask is on. Each clue gets a source. If the cause is still open when this reply ends and your next step is more investigating, offer the detective mask as the second offer in Next: or "mask" and I'\''ll work it as a detective. Skip the offer if you already made it for this case, or if the detective text is in force above.'
MASK_OFF='mask: off. The detective text above no longer applies.'
MASK_AGAIN='mask: detective is on again; its text is above.'

cd "$REPO" || exit 1
# args go by env: under `node -e`, rules-guard's main guard would resolve argv[1]
js() { node --input-type=module -e "import * as m from './claude/hooks/worktype.mjs'; const e=process.env; $1"; }
w() { S=$1 T=$2 Y=$3 K=${4-} js 'process.stdout.write(m.worktypeLine(e.S,Number(e.T),e.Y,e.K))'; }
clear_loaded() { S=$1 js 'm.clearLoaded(e.S)'; }
field() { node -e 'process.stdout.write(JSON.stringify(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))[process.argv[2]])??"")' "$STATE/worktype-$1.json" "$2"; }

w r 1 investigate >/dev/null
check_eq "rule 1, new type starts run 1" '1 "investigate"' "$(field r run) $(field r type)"
w r 2 investigate >/dev/null
check_eq "rule 1, new turn adds 1" 2 "$(field r run)"
w r 2 investigate >/dev/null
check_eq "rule 1, same turn counts once" 2 "$(field r run)"
w r 2 design >/dev/null
check_eq "rule 1, second report replaces the type" '"design" "investigate" 1' "$(field r type) $(field r from) $(field r run)"

check "rule 2, off with no mask sets declined" silent w a 3 investigate off
check_eq "rule 2, off with no mask sets declined (state)" true "$(field a declined)"
check "declined keeps the offer off" silent w a 4 investigate
w b 4 investigate on >/dev/null
check_eq "rule 2, off with mask on prints the off line" "$MASK_OFF" "$(w b 4 investigate off)"
check_eq "rule 2, off with mask on clears it" null "$(field b mask)"
check_eq "rule 3, on after unmask prints the again line" "$MASK_AGAIN" "$(w b 5 investigate on)"

check_eq "rule 3, on prints the detective text" "$TEXT" "$(w c 1 investigate on)"
check_eq "rule 3, on while on prints the text again" "$TEXT" "$(w c 2 investigate on)"
check "rule 6, nothing else" silent w c 3 investigate
check_eq "rule 3, on in other work is the detective" "$TEXT" "$(w d 1 implement on)"
check_eq "rule 3, on in other work sets the mask" '"investigate"' "$(field d mask)"
w e 1 investigate off >/dev/null; w e 2 investigate on >/dev/null
check_eq "rule 3, on clears declined" false "$(field e declined)"

clear_loaded c
check "rule 4, other work after a compact waits" silent w c 4 implement
check_eq "rule 4, investigating again reprints" "$TEXT" "$(w c 5 investigate)"
clear_loaded c
check_eq "rule 4, compact forces a reprint" "$TEXT" "$(w c 6 investigate)"

check_eq "rule 5, investigate offers" "$OFFER" "$(w f 1 investigate)"
for t in design implement other; do check "rule 5, $t prints nothing" silent w "g$t" 1 "$t"; done

printf '{bad' >"$STATE/worktype-h.json"
out=$(w h 1 investigate); rc=$?
check_eq "broken state counts as fresh" "0 $OFFER" "$rc $out"

check_eq "cli: prints the line, no newline" "$(printf %s "$OFFER" | wc -c)" "$(node "$SCRIPT" i 1 investigate '' | wc -c)"
check "switch off prints nothing" silent env CLAUDE_CONFIG_DIR="$TMP/offcfg" node "$SCRIPT" off 1 investigate on
check "switch off writes no state" [ ! -e "$STATE/worktype-off.json" ]
check "script never fails the report" silent node "$SCRIPT"

seed() { mkdir -p -m 700 "$STATE"; printf '{"loaded":["detective"]}' >"$STATE/worktype-S.json"; }
start() { printf '{"session_id":"S","source":"%s"}' "$1" | node "$EXP"; }
seed; start compact >/dev/null
check_eq "compact clears loaded" '[]' "$(field S loaded)"
seed; (sleep 0.3; printf '{"session_id":"S","source":"compact"}') | node "$EXP" >/dev/null
check_eq "compact clears loaded when the input is late" '[]' "$(field S loaded)"
seed; start startup >/dev/null
check_eq "startup keeps loaded" '["detective"]' "$(field S loaded)"

mkfifo "$TMP/fifo"
sleep 30 >"$TMP/fifo" & holder=$!
CLAUDE_CONFIG_DIR="$TMP/offcfg" node "$EXP" <"$TMP/fifo" >/dev/null & pid=$!
for _ in $(seq 20); do kill -0 "$pid" 2>/dev/null || break; sleep 0.25; done
rc=hung; kill -0 "$pid" 2>/dev/null || { wait "$pid"; rc=$?; }
kill "$pid" "$holder" 2>/dev/null; wait "$pid" "$holder" 2>/dev/null
check_eq "mask off reads no input" 0 "$rc"

printf '{"experimental":{"mask":true,"steward":true}}' >"$TMP/cfg/claudzilla.json"
out=$(start compact)
check "compact keeps the start text" has "$out" '# Mask'
check "compact keeps the start text (Steward)" has "$out" '# Steward'

summary worktype
