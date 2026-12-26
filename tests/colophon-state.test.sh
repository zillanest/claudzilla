#!/usr/bin/env bash
# The sh scripts colophon runs, run for real, and its golden data against the fixtures' other readers.
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
. "$REPO/tests/lib.sh"
H="$REPO/plugins/colophon/hooks"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

# script <file> <NAME>: the shipped text of `export const NAME = '...'`
script() { node -e 'const [f,n]=process.argv.slice(1);const m=require("fs").readFileSync(f,"utf8").match(new RegExp("^export const "+n+" = (\x27.*\x27)$","m"));process.stdout.write(new Function("return "+m[1])())' "$H/$1" "$2"; }
PRIVATE_DIR=$(script state-files.ts PRIVATE_DIR); WRITE=$(script state-files.ts WRITE); LOCK=$(script ledger.ts LOCK)
SWEEP=$(script ledger.ts SWEEP); VERSION=$(script state-files.ts VERSION)
mode() { ls -ld "$1" | cut -c1-10; }

pd() { sh -c "$PRIVATE_DIR" sh "$TMP/t"; }
TRD="$TMP/t/claudzilla-rules-$(id -u)"
mkdir "$TMP/t"
check_eq "state dir: answered" "$TRD" "$(pd)"
check_eq "state dir: private" drwx------ "$(mode "$TRD")"
rm -rf "$TRD"; mkdir "$TMP/t/victim"; ln -s "$TMP/t/victim" "$TRD"
check_eq "state dir: a planted link is never used" "" "$(pd)"
rm "$TRD"; mkdir "$TRD"; chmod 777 "$TRD"
check_eq "state dir: an open dir is never used" "" "$(pd)"

# write <file> <text> [private] [bytes the caller meant to send]
write() { printf '%s' "$2" | sh -c "$WRITE" sh "$1" "${3-}" "${4-$(printf '%s' "$2" | wc -c)}"; }
mkdir "$TMP/w"
# cat reports the temp file's mode while it is being written
check_eq "write: private from the start" -rw------- "$(mkdir "$TMP/bin"; printf '#!/bin/sh\nls -l "%s"/f.*.tmp | cut -c1-10 >&2\nexec /bin/cat\n' "$TMP/w" > "$TMP/bin/cat"; chmod +x "$TMP/bin/cat"; umask 022; echo x | PATH="$TMP/bin:$PATH" sh -c "$WRITE" sh "$TMP/w/f" private 2 2>&1)"
check_eq "write: private mode kept" -rw------- "$(mode "$TMP/w/f")"
(umask 022; write "$TMP/w/g" $'a\tb\n')
check_eq "write: state files keep the umask" -rw-r--r-- "$(mode "$TMP/w/g")"
check_eq "write: stdin lands as is" $'a\tb' "$(cat "$TMP/w/g")"
mkdir "$TMP/ro"; echo old > "$TMP/ro/f"; chmod 500 "$TMP/ro"
[ "$(id -u)" = 0 ] || check "write: refused folder fails and keeps the old file" eval '! write "$TMP/ro/f" new 2>/dev/null && [ "$(cat "$TMP/ro/f")" = old ]'
chmod 700 "$TMP/ro"
# the writer died after the spawn: nothing, or half, arrives on stdin
check "write: empty stdin keeps the old file" eval '! write "$TMP/w/g" "" "" 4 && [ "$(cat "$TMP/w/g")" = "$(printf "a\tb")" ]'
check "write: cut stdin keeps the old file" eval '! write "$TMP/w/g" "a" "" 4 && [ "$(cat "$TMP/w/g")" = "$(printf "a\tb")" ]'
check "write: multi-byte text counts in bytes" write "$TMP/w/g" $'a\tb\xc3\xa9\n'
check_eq "write: no temp file left" "f g" "$(ls "$TMP/w" | tr '\n' ' ' | sed 's/ $//')"

: > "$TMP/w/claudzilla-spend.lock"
check "lock: taken beside hud.pl's lock file" sh -c "$LOCK" sh "$TMP/w/claudzilla-spend.lock.d"
check "lock: a held lock is refused" not sh -c "$LOCK" sh "$TMP/w/claudzilla-spend.lock.d"

mkdir "$TMP/cfg"; ln -s "$TMP/cfg" "$TMP/cfglink"
for d in cfg cfglink; do
  touch -t 202001010000 "$TMP/cfg/claudzilla-spend.tsv.1.tmp"; : > "$TMP/cfg/claudzilla-spend.tsv.2.tmp"
  sh -c "$SWEEP" sh "$TMP/$d"
  check_eq "sweep $d: the stale temp goes, the live one stays" claudzilla-spend.tsv.2.tmp "$(ls "$TMP/cfg")"
done

G="$TMP/clone"; mkdir -p "$G/.github"; cp "$REPO/.github/next-version.sh" "$G/.github/"
g() { git -C "$G" -c user.name=t -c user.email=t@example.test -c commit.gpgsign=false -c tag.gpgsign=false -c core.hooksPath=/dev/null "$@"; }
ver() { sh -c "$VERSION" sh "$1"; }
g init -q; g commit -q --allow-empty -m "chore: start"
check_eq "version: none without a release tag" "" "$(ver "$G")"
g tag v1.2.0
check_eq "version: the tag at HEAD" v1.2.0 "$(ver "$G")"
g commit -q --allow-empty -m "docs: note"
check_eq "version: the last tag when no release is due" v1.2.0 "$(ver "$G")"
g commit -q --allow-empty -m "feat: more"
g tag backup
ln -s "$G" "$TMP/clonelink"
check_eq "version: the next tag when ahead" v1.3.0 "$(ver "$TMP/clonelink")"

cd "$REPO" || exit 1
golden() { node --experimental-strip-types --no-warnings --input-type=module -e "import * as g from './plugins/colophon/tests/golden.ts'; $1"; }
check "golden: SHARED equals the fixture file" golden 'import {readFileSync} from "node:fs"; import assert from "node:assert"; assert.deepStrictEqual(JSON.parse(g.SHARED), JSON.parse(readFileSync("tests/fixtures/hud-shared.json","utf8")))'
mkdir "$TMP/trace"; golden 'process.stdout.write(g.TRACE_ROW+"\n")' > "$TMP/trace/s1.hud.jsonl"
check_eq "golden: readHud reads TRACE_ROW" 's1 11e594f4' "$(node --input-type=module -e "import {readHud} from './claude/hooks/cost-trace.mjs'; const h=readHud(process.argv[1]); console.log([...h.tagged].map(([s,a])=>s+' '+[...a]).join())" "$TMP/trace")"

summary colophon-state
