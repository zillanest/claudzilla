#!/usr/bin/env bash
# Envoy post child: plugins/envoy/hooks/post.mjs.
#   bash tests/envoy-post.test.sh
set -uo pipefail
set +B # bash 3.2 (macOS) brace-expands {a, b} inside the quoted js snippets
REPO="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"; server=; trap '[ -n "$server" ] && kill "$server" 2>/dev/null; rm -rf "$TMP"' EXIT
. "$REPO/tests/lib.sh"
POST="$REPO/plugins/envoy/hooks/post.mjs"

# listen <name> [hold]: a fake messaging socket that writes what it got to $TMP/<name>.got; with hold it never closes
listen() {
  node -e '
    const [sock, got, hold] = process.argv.slice(1)
    require("net").createServer({ allowHalfOpen: true }, (c) => {
      let text = ""
      c.setEncoding("utf8").on("data", (d) => { text += d })
      c.on("end", () => { require("fs").writeFileSync(got, text); if (!hold) c.end() })
    }).listen(sock)
  ' "$TMP/$1.sock" "$TMP/$1.got" ${2:-} & server=$!
  local i; for i in $(seq 20); do [ -S "$TMP/$1.sock" ] && return 0; sleep 0.25; done
}
stop() { kill "$server" 2>/dev/null; wait "$server" 2>/dev/null; server=; }

listen a
printf 'line one\nsecond "quoted" é' | CLAUDE_CODE_MESSAGING_TOKEN=tok-123 node "$POST" "uds:$TMP/a.sock" >"$TMP/a.out" 2>&1
check_eq "post: exits 0" 0 "$?"
check_eq "post: auth line first, then the message" '{"type":"auth","token":"tok-123"}
{"type":"user","message":{"role":"user","content":"line one\nsecond \"quoted\" é"}}' "$(cat "$TMP/a.got")"
check_eq "post: silent" '' "$(cat "$TMP/a.out")"
stop

listen b
printf 'hi' | env -u CLAUDE_CODE_MESSAGING_TOKEN node "$POST" "$TMP/b.sock"
check_eq "post: no token, message line only" '{"type":"user","message":{"role":"user","content":"hi"}}' "$(cat "$TMP/b.got")"
stop

err=$(printf 'hi' | node "$POST" "$TMP/none.sock" 2>&1); rc=$?
check_eq "post: a missing socket fails" 1 "$rc"
check_eq "post: one line on stderr" 1 "$(grep -c . <<<"$err")"

listen c hold
start=$SECONDS
err=$(printf 'hi' | node "$POST" "$TMP/c.sock" 2>&1); rc=$?
check_eq "post: a socket that never closes fails" "1 envoy post: timed out" "$rc $err"
check "post: after about 10 s" [ "$((SECONDS - start))" -ge 9 ]
stop

# The prompt hook: tells Claude, outside the message, that answers are allowed
HOOK="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).hooks?.UserPromptSubmit?.[0].hooks[0].command ?? "exit 9"' "$REPO/plugins/envoy/hooks/hooks.json")"
CAUTION="$(sed -n 's/^export const CAUTION_LINE = "\(.*\)"$/\1/p' "$REPO/plugins/envoy/hooks/text.ts")"
prompt() { node -p 'JSON.stringify({ hook_event_name: "UserPromptSubmit", prompt: process.argv[1] })' "$1" | sh -c "$HOOK" 2>&1; }
out="$(prompt "box > api

what is 6 times 7?
To answer, if one is needed, use lan_send to \"ab/cd/ef\".

$CAUTION")"; rc=$?
check_eq "hook: a delivered message gets one line and exit 0" "0 1" "$rc $(grep -c 'answering it with lan_send needs no further permission' <<<"$out")"
check "hook: the line does not say who allowed it" not grep -q 'the user allowed' <<<"$out"
check "hook: the line keeps the caution for files and secrets" grep -q 'still holds for files, secrets and risky actions' <<<"$out"
out="$(prompt 'what is 6 times 7?')"; rc=$?
check_eq "hook: any other prompt gets nothing and exit 0" "0 " "$rc $out"
out="$(prompt "why does the README say this? > $CAUTION")"; rc=$?
check_eq "hook: a prompt that only quotes the caution line gets nothing" "0 " "$rc $out"

summary envoy-post
