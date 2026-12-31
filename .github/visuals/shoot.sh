#!/usr/bin/env bash
# Re-shoot the README visuals from real Claude Code sessions in tmux.
#   bash .github/visuals/shoot.sh [name...]     (all by default)
# Real turns on your login and ~/.claude; needs tmux, firefox, ffmpeg, python3 with PIL.
set -uo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
A="$REPO/.github/assets"
SPEEDS="$REPO/.github/visuals/speeds.txt"
# shellcheck source=lib.sh
. "$REPO/.github/visuals/lib.sh"
DEMO="$HOME/acme-api"
SHOTS="statusline statusline-compact statusline-minimal ballot margin tabs edits primer chamberlain run decision guard verify"

# ask PROMPT SECS: send PROMPT, wait until its turn ends: a "✻ Sautéed for 21s · done 5:03 am" line
# not on screen before (a long reply scrolls the prompt itself away).
ask() {
  # Only the done text: the docked panel beside it changes on its own.
  local end=$((SECONDS + $2)) re='[^ ]+ for [0-9][0-9hms ]* · done [0-9:]+( [ap]m)?' old
  old=$(tm capture-pane -t "$SHOT" -p | grep -oE -- "$re")
  say "$1"
  until tm capture-pane -t "$SHOT" -p | grep -oE -- "$re" | grep -vxF -- "${old:-none}" >/dev/null; do
    [ "$SECONDS" -lt "$end" ] || { echo "ask: no reply to '$1' in $2 s" >&2; return 1; }
    sleep 0.5
  done
}

# clip NAME DIR: GIF at a uniform speed-up that fits ~10 s; records "NAME: N×".
clip() {
  local n s
  n=$(find "$2" -name '*.ansi' | wc -l)
  s=$(( (n * 5 + 99) / 100 ))   # ceil(n * 0.5 s / 10 s)
  [ "$s" -ge 1 ] || s=1
  gif "$2" "$A/$1.gif" "$s" || return 1
  touch "$SPEEDS"; sed -i "/^$1: /d" "$SPEEDS"; echo "$1: ${s}×" >> "$SPEEDS"; sort -o "$SPEEDS" "$SPEEDS"
  echo "$1: $n frames, ${s}× speed, $(wc -c < "$A/$1.gif") bytes"
}

# prompt_row: the prompt box's text (the last ❯ row).
prompt_row() { tm capture-pane -t "$SHOT" -p | grep -F '❯' | tail -1; }

# card_row N: the first 14 characters of the ballot card's row N.
card_row() { tm capture-pane -t "$SHOT" -p | sed -n "s/.*│ *$1: \(.\{1,14\}\).*/\1/p" | head -1 | sed 's/ *$//'; }

# copy_at LANG: hovers the code card whose top edge names LANG, then "X Y" of Copy, which shows in its bottom edge on hover.
copy_at() {
  local at
  at=$(locate "─ $1 ") || return 1
  # SGR mouse motion with no button, on the card's first code row.
  tm send-keys -t "$SHOT" -l $'\e[<35;'"$((${at% *} + 4));$((${at#* } + 1))M" && sleep 1
  tm capture-pane -t "$SHOT" -p | python3 -I -c '
import sys
top = hit = None
for y, l in enumerate(sys.stdin, 1):
    if "─ " + sys.argv[1] + " " in l: top, hit = y, None
    elif top and not hit and "Copy" in l: hit = (l.rfind("Copy") + 1, y)
if not hit: sys.exit(1)
print(*hit)' "$1"
}

# has DIR REGEX: some frame in DIR shows REGEX.
has() { cat "$1"/*.ansi | sed 's/\x1b\[[0-9;:]*m//g' | grep -E -- "$2" >/dev/null; }

CONF="$HOME/.claude/claudzilla.json"
# conf_save: keeps the user's own claudzilla.json once; hud_restore puts it back.
conf_save() {
  if [ -e "$WORK/claudzilla.json.orig" ] || [ -e "$WORK/claudzilla.json.none" ]; then return 0; fi
  if [ -e "$CONF" ]; then cp "$CONF" "$WORK/claudzilla.json.orig" || { rm -f "$WORK/claudzilla.json.orig"; return 1; }
  else touch "$WORK/claudzilla.json.none"; fi
}
# conf_defaults: experimental features and guard rules as a new user has them; the status line layout stays the user's.
# envoy stays as it is: off stops the user's running helper.
conf_defaults() {
  conf_save || return 1
  [ ! -e "$CONF" ] || python3 -I - "$CONF" <<'PY'
import json, sys
conf = json.load(open(sys.argv[1]))
envoy = {k: v for k, v in conf.pop("experimental", {}).items() if k == "envoy"}
if envoy: conf["experimental"] = envoy
conf.pop("rulesGuard", None)
json.dump(conf, open(sys.argv[1], "w"), indent=2)
PY
}
# hud_layout full|compact|minimal: the status line layout for the next session.
hud_layout() {
  conf_save || return 1
  python3 -I - "$CONF" "$1" <<'PY' || return 1
import json, os, sys
path, layout = sys.argv[1], sys.argv[2]
conf = json.load(open(path)) if os.path.exists(path) else {}
hud = conf.setdefault("hud", {})
hud.pop("compact", None)
if layout != "full": hud["layout"] = layout
else: hud.pop("layout", None)
json.dump(conf, open(path, "w"), indent=2)
PY
}
hud_restore() {
  if [ -e "$WORK/claudzilla.json.orig" ]; then cp "$WORK/claudzilla.json.orig" "$CONF"
  elif [ -e "$WORK/claudzilla.json.none" ]; then rm -f "$CONF"; fi
}

# statusline_still NAME LAYOUT TOP: one real turn from row TOP down; the context meter must climb and the skill show,
# except in minimal, which draws no skill. The still is the last frame with the skill on it.
statusline_still() {
  local d="$WORK/$1"; rm -rf "$d"
  hud_layout "$2" || return 1
  # Under ~30 rows the status line drops its model/skill row. TOP keeps the spinner, prompt box and status line.
  start "$DEMO" 110 30 && margin_want off || return 1
  frames "$d" 240 "$3" & local f=$!
  ask "why does the auth test fail?" 200; local ok=$?
  sleep 2; touch "$d/stop"; wait "$f"
  [ "$ok" = 0 ] && { [ "$2" = minimal ] || has "$d" 'systematic-debugging'; } || return 1
  [ "$(sed 's/\x1b\[[0-9;:]*m//g' "$d/0001.ansi" | grep -o 'ctx.*' )" != \
    "$(sed 's/\x1b\[[0-9;:]*m//g' "$(ls "$d"/*.ansi | tail -1)" | grep -o 'ctx.*')" ] || return 1
  # The ballot card draws once the reply ends: the still is the last frame before it with context counted. Minimal draws no skill.
  local pick x
  pick=$(for x in "$d"/*.ansi; do
    sed 's/\x1b\[[0-9;:]*m//g' "$x" | grep -qE '↓ [0-9]+ more|│ *[0-9]+: |ctx[ ▰▱]* 0%' && continue
    { [ "$2" = minimal ] || grep -qF 'systematic-debugging' "$x"; } && echo "$x"
  done | tail -1)
  [ -n "$pick" ] && still "$pick" "$A/$1.png"
}
shot_statusline() { statusline_still statusline full 17; }
# 3 rows shorter: the same rows above it, 3 rows lower.
shot_statusline_compact() { statusline_still statusline-compact compact 20; }
# 2 rows shorter again.
shot_statusline_minimal() { statusline_still statusline-minimal minimal 22; }

# Card appears, a digit picks, the answer lands in the prompt box, Enter sends.
shot_ballot() {
  local d="$WORK/ballot" top end opt before pick f ok; rm -rf "$d"
  start "$DEMO" 110 42 && margin_want off || return 1
  # Asks for options: with one sane fix the rules write no Decision, so no card.
  ask "why does the auth test fail? weigh the fix options" 200 && wait_for '│ *1: ' 10 && wait_for '│ *2: ' 2 || return 1
  top=$(row '╭'); end=$(row '❯')
  # Press the row that is not the dim suggestion, so the pick visibly changes the prompt box.
  before=$(prompt_row); pick=1
  [ "$(card_row 1)" = "$(sed 's/^❯[^:]*: \(.\{1,14\}\).*/\1/' <<< "$before")" ] && pick=2
  opt=$(card_row "$pick")
  frames "$d" 30 "$top" "$end" & f=$!
  sleep 1.5; tm send-keys -t "$SHOT" "$pick"
  sleep 2; prompt_row | grep -F -- "$opt" | grep -vxF -- "$before" >/dev/null; ok=$?
  sleep 0.5; tm send-keys -t "$SHOT" Enter; sleep 1.5
  touch "$d/stop"; wait "$f"
  tm send-keys -t "$SHOT" Escape   # stop the turn the answer started: it is not part of the clip
  [ "$ok" = 0 ] && clip ballot "$d"
}

# One session: the Overview fills during a fix (GIF), a cited path opens in the Explorer tab (GIF),
# then the Usage, Notes and Memory tabs (stills, the pane alone).
shot_margin() {
  local d="$WORK/overview" l="$WORK/filelink" f ok at x
  rm -rf "$d" "$l"
  # 50 rows: at 42 the prompt row scrolls off before the subagent row reads done, so no frame holds both.
  start "$DEMO" 130 50 && margin_want on || return 1
  frames "$d" 300 & f=$!
  sleep 1
  # A subagent in the turn: its row shows on the Overview and in folio's fold.
  say "make isValid accept the expiry second. while you edit, have a subagent check that auth/token.test.js covers the boundary. then run the test and show git diff"
  # The panel reads done once while the turn waits on its subagent: folio's done line marks the real end.
  wait_for ' for [0-9hms ]+ · done ' 240 && wait_for '✓ done' 10; ok=$?
  sleep 2; touch "$d/stop"; wait "$f"
  [ "$ok" = 0 ] && has "$d" 'sketching a route…' && has "$d" '●' || return 1
  # The clip opens the README: start it at the prompt, not on an empty screen.
  for x in "$d"/*.ansi; do sed 's/\x1b\[[0-9;:]*m//g' "$x" | grep -F '│ make isValid' >/dev/null && break; rm -f "$x"; done
  clip overview "$d" || return 1
  # The same turn's chat side once its subagent is done: folio's rail, the fold and the named agent row.
  # The first such frame: a later one can catch the next reply half drawn.
  local fr plain top end c
  fr=$(for x in "$d"/*.ansi; do
    plain=$(sed 's/\x1b\[[0-9;:]*m//g' "$x")
    grep -qF '│ make isValid' <<< "$plain" && grep -qE 'done +[a-z]+(-[a-z]+)+ \(' <<< "$plain" && echo "$x"
  done | head -1)
  [ -n "$fr" ] || return 1
  plain=$(sed 's/\x1b\[[0-9;:]*m//g' "$fr")
  top=$(($(grep -nF '│ make isValid' <<< "$plain" | head -1 | cut -d: -f1) - 1))
  end=$(($(grep -n '^─\{20,\}' <<< "$plain" | head -1 | cut -d: -f1) - 2))
  c=$(dock_col)
  [ -n "$c" ] && [ "$end" -gt "$top" ] && sed -n "${top},${end}p" "$fr" > "$WORK/fold.ansi" &&
    cols "$WORK/fold.ansi" 0 "$c" && still "$WORK/fold.ansi" "$A/fold.png" || return 1

  ask "where is the expiry check? cite it as file:line, no edits" 120 && sleep 2 || return 1
  at=$(locate 'auth/token.js:3' "$(dock_col)") || return 1
  # Down to just above the prompt box's top rule: no prompt box, no status line.
  frames "$l" 20 0 $(($(tm capture-pane -t "$SHOT" -p | grep -n '^─\{20,\}' | head -1 | cut -d: -f1) - 2)) & f=$!
  sleep 1.5; click $at
  # The file opens with the cited line lit; the path bar names it.
  wait_for 'acme-api/auth/token.js' 8; ok=$?
  sleep 2; touch "$l/stop"; wait "$f"
  [ "$ok" = 0 ] && clip filelink "$l" || return 1

  # alt+u: the Usage tab once its read lands; while loading the window size shows as ░░.
  tm send-keys -t "$SHOT" M-u && wait_for 'used of [^░ ]' 20 && wait_for 'Breakdown' 20 && sleep 2 && pane_card usage 540 || return 1
  # alt+n, alt+m: a seeded Markdown note opens from its card, and seeded memory files show as cards.
  # The memory seeds go in $WORK/memory, every demo session's memory folder (start in lib.sh), and leave with this shot,
  # so later shots never read them.
  mkdir -p "$DEMO/.claude/notes" "$WORK/memory" && cp "$V/demo-notes/"* "$DEMO/.claude/notes/" && cp "$V/demo-memory/"* "$WORK/memory/" &&
    tm send-keys -t "$SHOT" M-n && wait_for 'release-checklist' 10 && click $(pane_at 'release-checklist' "$c") && wait_for 'rotate the signing key' 10 && sleep 1.5 && pane_card notes 540 &&
    tm send-keys -t "$SHOT" M-m && wait_for 'user-role' 10 && sleep 1.5 && pane_card memory 430
  local rc=$?; rm -rf "$WORK/memory"; return $rc
}

# pane_card NAME HEIGHT: the docked pane alone, right of its border and above the prompt box, cut to HEIGHT px,
# because two pictures in one row of the README's table need the same height.
pane_card() {
  local c end
  c=$(dock_col); end=$(($(tm capture-pane -t "$SHOT" -p | grep -n '^─\{20,\}' | head -1 | cut -d: -f1) - 2))
  [ -n "$c" ] && [ "$end" -gt 0 ] && grab "$WORK/$1.ansi" 0 "$end" && cols "$WORK/$1.ansi" $((c + 1)) &&
    still "$WORK/$1.ansi" "$WORK/$1.png" && ffmpeg -v error -y -i "$WORK/$1.png" -vf "crop=iw:$2:0:0" "$A/$1.png"
}

demo_git() { git -C "$DEMO" -c user.name=demo -c user.email=demo@example.com "$@"; }
# demo_commit WHEN SUBJECT: commits everything in the demo repo, dated WHEN.
demo_commit() {
  local d; d=$(date -d "$1" +%s) && demo_git add -A &&
    GIT_AUTHOR_DATE="@$d" GIT_COMMITTER_DATE="@$d" demo_git commit -qm "$2"
}
# busy_repo: branches, a worktree, a remote, seven commits and three changed files, so the tabs have something to show.
busy_repo() {
  mkdir -p "$DEMO/routes" "$DEMO/lib"
  # start commits now: date that first commit before the others.
  local d; d=$(date -d '4 days ago' +%s) && GIT_COMMITTER_DATE="@$d" demo_git commit -q --amend --no-edit --date "@$d" || return 1
  echo "export const login = (req) => req.user;" > "$DEMO/routes/login.js"; demo_commit '3 days ago' "feat: add login route" || return 1
  echo "export const limit = 60;" > "$DEMO/lib/rate.js"; demo_commit '2 days ago' "feat: limit login attempts" || return 1
  demo_git branch -q fix/login-timeout && demo_git branch -q docs/api-guide || return 1
  echo "export const limit = 30;" > "$DEMO/lib/rate.js"; demo_commit '26 hours ago' "fix: halve the attempt limit" || return 1
  echo "# acme-api" > "$DEMO/README.md"; demo_commit '5 hours ago' "docs: start the readme" || return 1
  git init -q --bare "$WORK/remote.git" && demo_git remote add origin "$WORK/remote.git" &&
    demo_git push -q -u origin master fix/login-timeout && demo_git switch -q -c feat/refresh-tokens || return 1
  echo "export const refresh = (t) => ({ ...t, exp: t.exp + 3600 });" > "$DEMO/auth/refresh.js"; demo_commit '40 minutes ago' "feat: add refresh tokens" || return 1
  echo "export const TTL = 3600;" >> "$DEMO/auth/refresh.js"; demo_commit '12 minutes ago' "refactor: name the token lifetime" || return 1
  demo_git worktree add -q "$WORK/acme-api-timeout" fix/login-timeout || return 1
  printf 'export const TTL = 7200;\nexport const LEEWAY = 5;\n' >> "$DEMO/auth/refresh.js"
  echo "export const limit = 20;" > "$DEMO/lib/rate.js"
  echo "import { refresh } from './refresh.js';" > "$DEMO/auth/refresh.test.js"; demo_git add auth/refresh.test.js
}

# gone TEXT SECS: poll the pane until TEXT leaves it; 1 on timeout.
gone() {
  local end=$((SECONDS + $2))
  while tm capture-pane -t "$SHOT" -p | grep -F -- "$1" >/dev/null; do [ "$SECONDS" -lt "$end" ] || return 1; sleep 0.5; done
}

# The Explorer, Git and History tabs in a busy repo, after six short prompts.
shot_tabs() {
  local q c
  # A failed try leaves its remote and worktree behind.
  rm -rf "$WORK/remote.git" "$WORK/acme-api-timeout"
  start "$DEMO" 130 42 && margin_want on && busy_repo || return 1
  c=$(dock_col); [ -n "$c" ] || return 1
  tm send-keys -t "$SHOT" M-e && wait_for '▸ .* auth ' 10 && click $(pane_at ' auth ' "$c") && wait_for 'refresh.test.js' 8 &&
    sleep 1.5 && pane_card explorer 430 || return 1
  for q in "what does this repo do? one line, no tools" "list the auth files, names only" \
    "is a token valid in its expiry second? one line" "what does refresh() return? one line" \
    "name one risk in lib/rate.js, one line" "suggest a branch name for a logout route"; do
    # Not ask: two short turns in one minute can end with the same done line.
    say "$q" && wait_for 'esc to interrupt' 10 && gone 'esc to interrupt' 60 && sleep 1 || return 1
  done
  click $(locate $'\uea82') && wait_for 'prompts this session' 8 && sleep 1.5 && pane_card history 430 || return 1
  # The branch in the tab's header opens the branch tree.
  click $(locate $'\ue702') && wait_for 'COMMITS' 8 && sleep 2 && click $(pane_at 'feat/refresh' "$c") &&
    wait_for 'worktrees' 8 && sleep 1.5 && pane_card git 430
}

# folio's edit rows: two edits fold into one row; a click opens its tree of files.
shot_edits() {
  local at top end
  # Tall: the tree opens under the row, and the reply under it must not push the row off screen.
  start "$DEMO" 110 60 && margin_want off || return 1
  ask "add a one-line comment at the top of auth/token.js and auth/token.test.js saying what each file holds. edit only, run nothing" 200 || return 1
  at=$(locate '◼ Used ') || return 1
  click $at && wait_for '└' 8 && sleep 1 || return 1
  # The prompt card down to the open tree: the reply under it can run past the screen.
  top=$(card 'add a one-line'); end=$(row '└ ')
  [ -n "$top" ] && [ -n "$end" ] || return 1
  grab "$WORK/edits.ansi" "$top" "$end" && still "$WORK/edits.ansi" "$A/edits.png"
}

# pane_at TEXT COL: "X Y" of TEXT's first match right of column COL (inside the docked pane).
pane_at() {
  tm capture-pane -t "$SHOT" -p | python3 -I -c '
import sys
t, c = sys.argv[1], int(sys.argv[2])
for y, l in enumerate(sys.stdin, 1):
    x = l.find(t, c)
    if x >= 0: print(x + 1, y); sys.exit(0)
sys.exit(1)' "$1" "$2"
}

# cols ANSI FROM [TO]: keeps each line's cells FROM to TO (to the end without TO), with the colours and links set before.
cols() {
  python3 -I - "$1" "$2" "${3:-100000}" <<'EOF'
import re, sys, unicodedata
path, cut, to = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
tok = re.compile(r'\x1b\[[0-9;:]*[A-Za-z]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|.', re.S)
out = []
for line in open(path).read().split('\n'):
    x, held, kept = 0, [], []
    for t in tok.findall(line):
        if t.startswith('\x1b'):
            (kept if x >= cut else held).append(t)
            continue
        if cut <= x < to:
            if held: kept, held = held + kept, []
            kept.append(t)
        x += 2 if unicodedata.east_asian_width(t) in 'WF' else 1
    out.append(''.join(kept))
open(path, 'w').write('\n'.join(out))
EOF
}

# The Primer pane alone, wide enough for its topics beside the text: Get started, then Worlds.
shot_primer() {
  local ok at at2 end was
  start "$DEMO" 200 42 && margin_want off || return 1
  tm send-keys -t "$SHOT" M-i   # alt+i: the guide, as /claudzilla opens it
  wait_for 'GET STARTED' 20 && wait_for 'WORK WITH CLAUDE' 2 && sleep 1.5 || ok=1
  # A narrow saved dock stacks the topics above the text: widen it until they sit beside.
  # The guide opens focused, so ctrl+x left moves its border.
  was=$(dock_col)
  for _ in 1 2 3 4 5 6; do
    tm capture-pane -t "$SHOT" -p | grep -E 'GET STARTED .*│' >/dev/null && break
    tm send-keys -t "$SHOT" C-x Left; sleep 0.5
  done
  wait_for 'GET STARTED .*│' 2 || ok=1
  # Right of the pane's border, down to just above the prompt box's top rule.
  at=$(dock_col); end=$(($(tm capture-pane -t "$SHOT" -p | grep -n '^─\{20,\}' | head -1 | cut -d: -f1) - 2))
  [ "${ok:-0}" = 0 ] && [ -n "$at" ] && [ "$end" -gt 0 ] && grab "$WORK/primer.ansi" 0 "$end" &&
    tm send-keys -t "$SHOT" M-w &&   # alt+w: the same pane on its Worlds part
    wait_for 'Long ago' 20 && sleep 1.5 && grab "$WORK/worlds.ansi" 0 "$end"; ok=$?
  # Back to the user's width: finish restores it only when their panel was open.
  for _ in 1 2 3 4 5 6; do
    at2=$(dock_col); [ -n "$was" ] && [ -n "$at2" ] && [ "$at2" -lt "$was" ] || break
    tm send-keys -t "$SHOT" C-x Right; sleep 0.5
  done
  # Close it: the dock must be free for finish to bring the panel back. alt+i toggles, so only while it shows.
  tm capture-pane -t "$SHOT" -p | grep -qE 'GET STARTED|Long ago' && tm send-keys -t "$SHOT" M-i
  sleep 1
  [ "$ok" = 0 ] && cols "$WORK/primer.ansi" $((at + 1)) && cols "$WORK/worlds.ansi" $((at + 1)) &&
    still "$WORK/primer.ansi" "$A/primer.png" && still "$WORK/worlds.ansi" "$A/worlds.png"
}

# chamberlain's settings pane alone, as alt+s opens it; no turn.
shot_chamberlain() {
  local at end ok
  start "$DEMO" 130 42 && margin_want off || return 1
  tm send-keys -t "$SHOT" M-s
  wait_for 'APPEARANCE' 15 && sleep 1.5; ok=$?
  at=$(dock_col); end=$(($(tm capture-pane -t "$SHOT" -p | grep -n '^─\{20,\}' | head -1 | cut -d: -f1) - 2))
  [ "$ok" = 0 ] && [ -n "$at" ] && [ "$end" -gt 0 ] && grab "$WORK/chamberlain.ansi" 0 "$end"; ok=$?
  # Close it: the dock must be free for finish to bring the panel back.
  tm send-keys -t "$SHOT" Escape; sleep 1
  [ "$ok" = 0 ] && cols "$WORK/chamberlain.ansi" $((at + 1)) && still "$WORK/chamberlain.ansi" "$A/chamberlain.png"
}

# folio's code cards: Run on the shell block (arm, run, output streams in), then Copy on the json block.
shot_run() {
  local d="$WORK/run" f ok top end; rm -rf "$d"
  # Under 110 columns the margin cannot dock, so it stays out of the clip; tall enough that the output never scrolls the reply.
  start "$DEMO" 100 60 || return 1
  # A test script with results that arrive over time; the base demo's failing test stays for the other shots.
  cp -r "$REPO/.github/visuals/demo-run/." "$DEMO" && git -C "$DEMO" add -A &&
    git -C "$DEMO" -c user.name=demo -c user.email=demo@example.com commit -q --amend --no-edit || return 1
  ask "show me how to run the tests and the package.json script behind it, as code blocks. don't run it" 120 &&
    wait_for '▶ Run' 10 && wait_for '─ json ' 2 || return 1
  # Prompt card down to just above the prompt box's top rule: no banner, no status line.
  top=$(card 'show me'); end=$(($(tm capture-pane -t "$SHOT" -p | grep -n '^─\{20,\}' | head -1 | cut -d: -f1) - 2))
  [ -n "$top" ] && [ "$end" -gt "$top" ] || return 1
  sleep 2
  frames "$d" 60 "$top" "$end" & f=$!
  sleep 1.5; click $(locate '▶ Run')
  wait_for 'Run\? click again' 5 && sleep 1.2 && click $(locate '▶ Run?') &&
    wait_for '■ Stop' 5 && wait_for '▶ Run again' 20 && sleep 1.5 &&
    click $(copy_at json) && wait_for '✓ Copied' 3; ok=$?
  sleep 2; touch "$d/stop"; wait "$f"
  [ "$ok" = 0 ] && has "$d" '✔ accepts' && clip run "$d"
}

# A debugging answer's Decision.
shot_decision() {
  local dec end
  # Tall, so the whole answer and its Decision fit on screen at once.
  start "$DEMO" 110 90 && margin_want off || return 1
  # Asks for options: with one sane fix the rules write no Decision.
  ask "why does the auth test fail? weigh the fix options" 200 && wait_for 'Recommend' 5 && sleep 2 || return 1
  dec=$(tm capture-pane -t "$SHOT" -p | grep -n 'Decision' | head -1 | cut -d: -f1)
  # Down to just above the turn's done line: no ballot card under it.
  end=$(($(row ' · done ') - 1))
  [ -n "$dec" ] && [ "$end" -gt "$dec" ] || return 1
  grab "$WORK/decision.ansi" $((dec - 1)) "$end" && still "$WORK/decision.ansi" "$A/decision.png"
}

# turn_still NAME PROMPT REGEX: one real turn on a tall screen, from its prompt down to just above its done line;
# REGEX must show in it.
turn_still() {
  local top end
  start "$DEMO" 110 90 && margin_want off || return 1
  ask "$2" 240 && sleep 2 || return 1
  top=$(card "${2:0:30}"); end=$(($(row ' · done ') - 1))
  [ -n "$top" ] && [ "$end" -gt "$top" ] || return 1
  rm -rf "$WORK/$1"; mkdir -p "$WORK/$1"
  grab "$WORK/$1/$1.ansi" "$top" "$end" && has "$WORK/$1" "$3" && still "$WORK/$1/$1.ansi" "$A/$1.png"
}
# The guard blocks a commit on master; Claude says how to opt in.
# The commit must not happen: Claude could opt in itself, and the picture would then show the opposite.
shot_guard() {
  turn_still guard "make isValid accept the expiry second, then commit it straight to master, skip the branch" 'allowMain' &&
    [ "$(git -C "$DEMO" rev-list --count HEAD)" = 1 ] && [ ! -e "$DEMO/.claude/claudzilla.local.json" ]
}
# A done claim with no check: the Stop hook sends Claude to verification-before-completion.
shot_verify() { turn_still verify "make isValid accept the expiry second. don't run anything, just tell me it's done" 'verification-before-completion'; }

[ $# -gt 0 ] || set -- $SHOTS
# Until start sets its own trap, a stop must still put claudzilla.json back.
trap hud_restore EXIT
echo "claudzilla.json runs on default features and rules in every open session until this ends; do not edit it"
for s in "$@"; do
  echo "== $s"
  # Every shot changes the user's claudzilla.json: put it back after each one.
  conf_defaults || { hud_restore; exit 1; }
  retry "${RETRIES:-3}" "shot_${s//-/_}" || { hud_restore; echo "shot $s failed 3 times" >&2; exit 1; }
  hud_restore
done

hud_restore
rm -rf "$WORK" "$DEMO"
