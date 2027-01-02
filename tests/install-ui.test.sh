#!/usr/bin/env bash
# install-ui.sh: the checklist drawn from state files.
#   bash tests/install-ui.test.sh
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
. "$REPO/tests/lib.sh"
TMP="$(mktemp -d)"; trap 'rm -rf "${TMP:?}"' EXIT
# bash counts characters, not bytes, only in a UTF-8 locale.
export LC_ALL="$(locale -a | grep -iE '^(C|en_US)\.utf-?8$' | head -1)"
unset NO_COLOR COLORTERM
check "sourcing prints nothing and sets no trap or option" silent bash -c 'o=$-; t=$(trap -p); . "$1"; [ "$o" = "$-" ] && [ "$(trap -p)" = "$t" ]' _ "$REPO/install-ui.sh"
. "$REPO/install-ui.sh"

check_eq "mode: live" live "$(ui_mode 1 xterm-256color UTF-8 40 90 5)"
check_eq "mode: 21 rows and 60 columns are enough" live "$(ui_mode 1 xterm UTF-8 21 60 5)"
for a in "0 xterm UTF-8 40 90" "1 dumb UTF-8 40 90" "1 xterm ISO-8859-1 40 90" "1 xterm UTF-8 40 59" "1 xterm UTF-8 20 90"; do
  check_eq "mode: plain for $a" plain "$(ui_mode $a 5)"
done
check_eq "mode: unknown size is plain" plain "$(ui_mode 1 xterm UTF-8 '' '' 5 2>&1)"

S="$TMP/state"
reset() { rm -rf "$S"; mkdir "$S"; printf '%s\n' 'files|Files|link rules' 'set|Settings|merge yours' 'font|Font|download MesloLGS NF' 'mk|Marketplaces|download 3 plugin sources' 'pl|Plugins|install 13 plugins' > "$S/steps"; }
st() { printf '%s\n' "$2" > "$S/$1"; }
strip() { sed $'s/\e\\[[0-9;]*[A-Za-z]//g'; }
# frame [tick] [secs]: one frame under the installer's shell options.
frame() { ( set -euo pipefail; ui_colours; ui_frame "$S" "${1:-0}" "${2:-17}" ); }
# line <n> [frame args]: that line of the stripped frame.
line() { local n=$1; shift; frame "$@" | strip | sed -n "${n}p"; }

reset
check_eq "waiting: name" "  ·  Plugins" "$(line 13)"
check_eq "waiting: todo" "     install 13 plugins" "$(line 14)"
check_eq "bottom line" "  17 s passed" "$(line 16)"

st s.mk 'run||'; st now '1|4|caveman|connecting'
check_eq "running: name, bar and count" "  ⠋  Marketplaces    ━━━━━━━━━━━━━━━━  1/4" "$(line 10)"
check_eq "running: item and text" "     caveman         connecting" "$(line 11)"
check "running: 4 cells are filled" has "$(frame)" $'\e[38;5;73m━━━━\e[38;5;240m━━━━━━━━━━━━\e[0m'
check_eq "running: the tick turns the spinner" "  ⠙" "$(line 10 11 | cut -c1-3)"
check_eq "running: without colour the bar still shows 4 cells" "  ⠋  Marketplaces    ━━━━────────────  1/4" "$(NO_COLOR=1 line 10)"
st now '0|0|keybindings.json|adding shortcuts'
check_eq "running: a long item keeps a space, no count is an empty bar" "     keybindings.json adding shortcuts" "$(line 11)"
check_eq "running: count 0 has no bar and no count" "  ⠋  Marketplaces    " "$(NO_COLOR=1 line 10)"
rm "$S/now"; check_eq "running: no now file yet" 16 "$(frame 2>&1 | wc -l | tr -d ' ')"

st s.mk 'ok|21|4 ready'
check_eq "finished: mark, name and time" "$(printf '  ✓  %-44s%6s' Marketplaces '21 s')" "$(line 10)"
check_eq "finished: result" "     4 ready" "$(line 11)"
st s.mk 'ok|0|4 ready'; check "finished: under a second" has "$(line 10)" "  <1 s"
printf 'ok|3|no newline' > "$S/s.mk"; check_eq "a state file without a newline" "     no newline" "$(line 11)"
st s.mk 'warn|19|ponytail failed'
check "failed: mark" has "$(line 10)" "!  Marketplaces"
check "failed: yellow" has "$(frame)" $'\e[38;5;180m!'

reset; check_eq "frame height: all waiting" 16 "$(frame | wc -l | tr -d ' ')"
st s.files 'ok|0|42 linked'; st s.set 'warn|1|one failed'; st s.font 'run||'; st now '2|4|Italic|downloading'
check_eq "frame height: mixed" 16 "$(frame 2>&1 | wc -l | tr -d ' ')"
for i in files set font mk pl; do st s.$i 'ok|1|done'; done
check_eq "frame height: all finished" 16 "$(frame | wc -l | tr -d ' ')"

long=$(printf '%080d' 0); long=${long//0/→}
reset; printf '%s\n' "a|$long|$long" "b|$long|x" "c|$long|x" > "$S/steps"
st s.b "ok|100|$long"; st s.c 'run||'; st now "1|4|$long|$long"
wide=0; while IFS= read -r l; do [ ${#l} -le $wide ] || wide=${#l}; done <<<"$(frame 0 99999 | strip)"
check "long text is cut below 60 columns (widest: $wide)" [ "$wide" -lt 60 ]

reset; st s.files 'ok|1|done'; st s.font 'run||'; st now '1|4|Bold|x'
out=$(NO_COLOR=1 frame)
check "no colour: no colour codes" not has "$out" $'\e[38'
check "no colour: no bold" not has "$out" $'\e[1m'
check "256 colours: green" has "$(frame)" $'\e[38;5;71m'
check "true colour: green" has "$(COLORTERM=truecolor frame)" $'\e[38;2;78;186;101m'

reset; rm "$S/steps"; check "no steps file: still draws" frame >/dev/null
reset; st s.mk 'run||'; : > "$S/now"; check_eq "empty now: no bar, no count" "  ⠋  Marketplaces    " "$(line 10)"
check_eq "mode: no step count" plain "$(ui_mode 1 xterm UTF-8 '' 90 2>&1)"
reset; st s.mk 'run||'; J="$TMP/jobs"; mkdir "$J"; : > "$J/a@x.log"; : > "$J/a@x.rc"; : > "$J/b@x.log"; : > "$J/c@y.log"
st now "@$J|3|installing|"
check "jobs: count of finished" has "$(line 10)" "1/3"
check_eq "jobs: running names" "     b               installing, with c" "$(line 11)"

# load <bytes or -> <total> <exact|about>: one download in $S, measured once, then drawn (line $n).
load() { ( set -euo pipefail; ui_colours; UI_DIR=$S UI_MODE=live; rm -f "$S/dl"; ui_load 1 4 caveman "$S/dl" "$2" "$3" 0 7
  [ "$1" = - ] || head -c "$1" /dev/zero > "$S/dl"; ui_measure "$S" 0; ui_frame "$S" 0 3 ) | strip | sed -n "${n:-11}p"; }
# cells <load args>: filled cells of the item's bar (without colour the empty ones differ).
# No [!━]: macOS sorts ━ and ─ as equal, so a bracket matches both.
cells() { local l e; l=$(NO_COLOR=1 load "$@"); e=${l//━/}; echo $(( ${#l} - ${#e} )); }
reset; st s.mk 'run||'
check "exact: megabytes" has "$(load 1800000 2600000 exact)" "  1.8 of 2.6 MB"
check_eq "exact: 11 cells" 11 "$(cells 1800000 2600000 exact)"
check "about: megabytes" has "$(load 4000000 8000000 about)" "  4.0 of about 8 MB"
check_eq "about: 8 cells" 8 "$(cells 4000000 8000000 about)"
check "over the kept size: megabytes" has "$(load 9000000 8000000 about)" "  9.0 of about 8 MB"
check_eq "over the kept size: full bar" 16 "$(cells 9000000 8000000 about)"
check_eq "no kept size: no bar" "     caveman         9.0 MB so far" "$(load 9000000 0 about)"
check_eq "nothing yet" "     caveman         connecting" "$(load - 8000000 about)"
l=$(load 10773971 10773971 about); check "widest item line: ${#l}" [ "${#l}" -le 59 ]
printf 'HTTP/2 302\r\ncontent-length: 5\r\n\r\nHTTP/2 200\r\nContent-Length: 2600000\r\n\r\n' > "$S/head"
check "header file: the last content-length" has "$(load 1800000 "$S/head" exact)" "1.8 of 2.6 MB"
kept=$( set -euo pipefail; ui_colours; UI_DIR=$S UI_MODE=live; ui_load 1 4 caveman "$S/dl" 8000000 about 0 7
  head -c 5000000 /dev/zero > "$S/dl"; ui_measure "$S" 0; rm "$S/dl"; ui_measure "$S" 1; ui_frame "$S" 0 3 )
check "bar never shrinks" has "$kept" "5.0"
# The glob: a pack from before this item is not this item's download.
P="$S/m/a..~x/.git/objects/pack"; mkdir -p "$P"; head -c 3000000 /dev/zero > "$P/pack-old.pack"
glob() { ( set -euo pipefail; UI_DIR=$S UI_MODE=live; ui_load 1 4 x "$S/m/*/.git/objects/pack/*pack*" 8000000 about 0 7; eval "$1"; ui_measure "$S" 0; echo "got=$UI_GOT" ); }
check_eq "glob: an earlier pack is not picked" "got=" "$(glob :)"
check_eq "glob: the growing pack is, an index is not" "got=1000" "$(glob 'sleep 1.1; head -c 1000 /dev/zero > "$P/tmp_pack_Ab"; head -c 9 /dev/zero > "$P/pack-new.idx"')"
speed=$( set -euo pipefail; UI_DIR=$S UI_MODE=live; rm -f "$S/dl"; ui_load 1 4 x "$S/dl" 8000000 about 1000000 11
  head -c 1000000 /dev/zero > "$S/dl"; ui_measure "$S" 0; head -c 5000000 /dev/zero > "$S/dl"; ui_measure "$S" 2; echo "$UI_SPEED $UI_ETA"
  ui_measure "$S" 3; echo "[$UI_SPEED] $UI_ETA"; : > "$S/now"; ui_measure "$S" 6; echo "[$UI_SPEED] $UI_ETA"; ui_measure "$S" 99; echo "$UI_ETA" )
check_eq "speed over 3 s, then the average between downloads, then fixed counts down to a floor" $'2000000 15\n[1333333] 15\n[] 10\n5' "$speed"
# grow <bytes> <second>: the download in $S/dl is that big at that second.
grow() { head -c "$1" /dev/zero > "$S/dl"; ui_measure "$S" "$2"; }
tail_=$( set -euo pipefail; UI_DIR=$S UI_MODE=live; rm -f "$S/dl" "$S/b"; ui_load 0 4 a "$S/dl" 5400000 exact 0 7
  grow 1000000 0; grow 5000000 1; for i in 2 3 4 5; do grow $((4900000 + i * 100000)) $i; done
  ui_load 1 4 b "$S/b" 8000000 about 0 7; : > "$S/b"; ui_measure "$S" 6; echo "$UI_ETA" )
check_eq "a slow tail: the next item goes by the average" 20 "$tail_"
stall=$( set -euo pipefail; UI_DIR=$S UI_MODE=live; rm -f "$S/dl"; ui_load 0 4 a "$S/dl" 8000000 about 0 7
  grow 1000000 0; grow 2000000 1; a=$UI_ETA; grow 2000000 2; grow 2000000 3; grow 2000000 4; b=$UI_ETA
  grow 2000000 5; c=$UI_ETA; grow 3000000 6; echo "$a $b [$c] $UI_ETA" )
check_eq "a stall of 4 s: working out until it grows" "15 15 [] 25" "$stall"
full=$( set -euo pipefail; UI_DIR=$S UI_MODE=live; rm -f "$S/dl"; ui_load 0 4 a "$S/dl" 2000000 exact 0 7
  grow 1000000 0; grow 2000000 1; ui_measure "$S" 9; echo "$UI_ETA" )
check_eq "a finished download is not a stall" 10 "$full"
packed=$( set -euo pipefail; UI_DIR=$S UI_MODE=live; ui_load 0 4 a "$S/m/*/.git/objects/pack/*pack*" 8000000 about 0 7
  sleep 1.1; head -c 7000000 /dev/zero > "$P/pack-f.pack"; ui_measure "$S" 0; ui_measure "$S" 9; echo "$UI_ETA" )
check_eq "a renamed pack is finished, even under the kept size" 10 "$packed"
printf 'content-length: 02600000\r\n' > "$S/head0"
check "header file: a leading zero" has "$(load 1800000 "$S/head0" exact)" "1.8 of 2.6 MB"

slow=$( set -euo pipefail; UI_DIR=$S UI_MODE=live; : > "$S/dl"; ui_load 1 4 x "$S/dl" 8000000 about 0 7
  ui_measure "$S" 0; head -c 900000 /dev/zero > "$S/dl"; ui_measure "$S" 2; echo "[$UI_SPEED]" )
check_eq "an empty file is still connecting: not part of the speed" "[]" "$slow"

two=$( set -euo pipefail; UI_DIR=$S UI_MODE=live; rm -f "$S/a" "$S/b"; ui_load 0 4 a "$S/a" 8000000 about 0 7
  head -c 2000000 /dev/zero > "$S/a"; ui_measure "$S" 0; ui_load 1 4 b "$S/b" 8000000 about 0 7
  head -c 100000 /dev/zero > "$S/b"; ui_measure "$S" 1; echo "[$UI_SPEED]" )
check_eq "a new file starts a new speed" "[]" "$two"

left() { ( ui_eta "$@"; echo "$UI_ETA" ); }
check_eq "left" 25 "$(left 20000000 2000000 11)"
check_eq "left: no speed" "" "$(left 20000000 0 11)"
# bottom <secs> [speed] [eta]
bottom() { ( UI_SPEED=${2:-} UI_ETA=${3:-}; line 16 0 "$1" ); }
reset; check_eq "bottom line: no download" "  3 s passed" "$(bottom 3)"
: > "$S/ahead"
check_eq "bottom line: before any speed" "  3 s passed   working out the time left" "$(bottom 3)"
check_eq "bottom line: speed and time left" "  17 s passed   about 25 s left   2.7 MB/s" "$(bottom 17 2700000 25)"

# live <function>: runs it in a fresh shell with the mode forced to live.
# perl: a test run in the background inherits an ignored Ctrl+C, which bash cannot trap.
live() { SIZE="$TMP/size" perl -e '$SIG{INT} = "DEFAULT"; exec @ARGV' bash -c 'set -euo pipefail; . "$1"; ui_mode() { echo live; }; ui_size() { cat "$SIZE"; }; "$2"' _ "$REPO/install-ui.sh" "$1" >"$TMP/out" 2>&1; }
echo '40 90' > "$TMP/size"
shown() { strip <"$TMP/out" | tr -d '\r' | grep -nx "$1" | head -1 | cut -d: -f1; }
ends_shown() { [ "$(tail -c 6 "$TMP/out")" = $'\e[?25h' ]; }
gone() { local p; p=$(sed -n 's/.*PID=\([0-9]*\).*/\1/p' "$TMP/out" | head -1); [ -n "$p" ] && ! kill -0 "$p" 2>/dev/null; }
noisy() { echo a; echo b >&2; UI_RESULT=done; }
held() { ui_open 'x|Files|todo'; echo "PID=$UI_PID $UI_DIR"; ui_step x noisy; sleep .3; echo MARK; ui_close ok Ready hint; }
export -f noisy held
live held
check "held output: after the steps, at close" [ "$(shown a)" -gt "$(shown MARK)" -a "$(shown b)" -gt "$(shown MARK)" ]
check "painter stops: gone after ui_close" gone
check "painter stops: cursor shown last after ui_close" ends_shown
check "close: headline" has "$(strip <"$TMP/out")" "✓  Ready"
aborted() { ui_open 'x|Files|todo'; echo "PID=$UI_PID $UI_DIR"; ui_abort; }
export -f aborted; live aborted
check "painter stops: gone after ui_abort" gone
check "painter stops: cursor shown last after ui_abort" ends_shown
boom() { echo why; false; echo unreached; }
failing() { ui_open 'x|Files|todo'; echo "PID=$UI_PID $UI_DIR"; ui_step x boom; echo unreached; }
export -f boom failing; live failing; rc=$?
check "failing step: non-zero" [ "$rc" -ne 0 ]
check "failing step: nothing after it runs" not grep -q unreached "$TMP/out"
check "failing step: held error printed" [ -n "$(shown why)" ]
check "failing step: painter gone and cursor shown" eval 'gone && ends_shown'
check "failing step: folder removed" [ ! -e "$(sed -n 's/.*PID=[0-9]* \([^ ]*\)$/\1/p' "$TMP/out" | head -1)" ]
int() { sh -c 'kill -INT $PPID'; }
interrupted() { ui_open 'x|Files|todo'; ui_step x int; }
export -f int interrupted; live interrupted; check_eq "Ctrl+C: exit 130" 130 "$?"
quick() { UI_RESULT=done; }
peek() { echo "now=[$(cat "$UI_DIR/now")]"; }
stale() { ui_open 'x|Files|todo' 'y|Plugins|todo'; ui_item 3 4 old label; ui_step x quick; ui_jobs /nowhere 13; ui_step y peek; ui_close ok Ready hint; }
export -f peek quick stale; live stale
check "a new step starts with an empty now" [ -n "$(shown 'now=\[\]')" ]
resize() { ui_open 'x|Files|todo'; sleep 1.2; echo '41 90' > "$SIZE"; sleep 2.2; ui_close ok Ready hint; }
export -f resize; echo '40 90' > "$TMP/size"; live resize
ups=$(grep -o $'\e\[4A' "$TMP/out" | wc -l); frames=$(grep -o 's passed' "$TMP/out" | wc -l)
check_eq "resize: one fresh frame below, with no cursor-up" 2 "$((frames - ups))"
shrink() { ui_open 'x|Files|todo'; sleep .3; echo '5 90' > "$SIZE"; sleep 2.2; ui_step x quick; ui_close ok Ready hint; }
export -f shrink; echo '40 90' > "$TMP/size"
SIZE="$TMP/size" bash -c 'set -euo pipefail; . "$1"; eval "real_$(declare -f ui_mode)"; ui_mode() { real_ui_mode 1 xterm UTF-8 "$4" "$5" "$6"; }; ui_size() { cat "$SIZE"; }; shrink' _ "$REPO/install-ui.sh" >"$TMP/out" 2>&1
check "resize too small: plain lines from there" grep -q 'ok Files: done' "$TMP/out"
check "resize too small: no headline" not grep -q 'Ready' "$TMP/out"

# WINCH makes the painter look at once, before the next once-a-second check.
winched() { ui_open 'x|Files|todo'; s=$SECONDS; while [ "$SECONDS" = "$s" ]; do sleep .02; done; sleep .2
  echo '5 90' > "$SIZE"; kill -WINCH "$UI_PID"; sleep .4; [ ! -e "$UI_DIR/small" ] || echo SMALL; echo MARK; ui_check; ui_close ok Ready hint; }
export -f winched; echo '40 90' > "$TMP/size"
SIZE="$TMP/size" bash -c 'set -euo pipefail; . "$1"; eval "real_$(declare -f ui_mode)"; ui_mode() { real_ui_mode 1 xterm UTF-8 "$4" "$5" "$6"; }; ui_size() { cat "$SIZE"; }; winched' _ "$REPO/install-ui.sh" >"$TMP/out" 2>&1
check "WINCH: seen at once" grep -q SMALL "$TMP/out"
check "too small: the bottom line is removed" grep -qF $'\r\e[1A\e[2KSMALL' "$TMP/out"

# A gone terminal: the print fails, the cleanup still happens. A closed handle, since macOS has no /dev/full.
noterm() { ui_open 'x|Files|todo'; echo "PID=$UI_PID $UI_DIR"; exec 8>&-; exit 3; }
export -f noterm; echo '40 90' > "$TMP/size"; live noterm; check_eq "abort without a terminal: exit code kept" 3 "$?"
check "abort without a terminal: folder removed" [ ! -e "$(sed -n 's/.*PID=[0-9]* \([^ ]*\)$/\1/p' "$TMP/out" | head -1)" ]
noted() { echo noted; UI_RESULT=done; }
once() { ui_open 'x|Files|todo'; ui_step x noted; echo '5 90' > "$SIZE"; sleep 2.2; ui_check; ui_abort; }
export -f noted once; echo '40 90' > "$TMP/size"
SIZE="$TMP/size" bash -c 'set -euo pipefail; . "$1"; eval "real_$(declare -f ui_mode)"; ui_mode() { real_ui_mode 1 xterm UTF-8 "$4" "$5" "$6"; }; ui_size() { cat "$SIZE"; }; once' _ "$REPO/install-ui.sh" >"$TMP/out" 2>&1
check_eq "switched to plain: held lines printed once" 1 "$(grep -c noted "$TMP/out")"

summary install-ui
