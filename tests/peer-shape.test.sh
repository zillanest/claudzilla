#!/usr/bin/env bash
# Folio reads the text envoy builds for a message from another machine; the two plugins cannot import each other.
#   bash tests/peer-shape.test.sh
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
. "$REPO/tests/lib.sh"

got=$(node --experimental-strip-types --no-warnings --input-type=module -e "
import { deliveryText } from '$REPO/plugins/envoy/hooks/text.ts'
import { peerOf } from '$REPO/plugins/folio/hooks/peer.ts'
console.log(JSON.stringify(peerOf(deliveryText({ machine: 'Workshop-PC', fp: 'c55219e8'.repeat(8), name: 'api-login', body: 'one\ntwo', replyTo: 'x' }))))
" 2>&1)
check_eq "folio reads envoy's message" '{"who":"api-login","machine":"Workshop-PC","body":"one\ntwo"}' "$got"

got=$(node --experimental-strip-types --no-warnings --input-type=module -e "
import { deliveryText } from '$REPO/plugins/envoy/hooks/text.ts'
import { peerOf } from '$REPO/plugins/folio/hooks/peer.ts'
const names = ['desktop [1a2b3c4d5e6f7a8b]', 'desktop ［1a2b3c4d5e6f7a8b］', 'desktop 1a2b3c4d5e6f7a8b', '【】']
console.log(names.map((machine) => peerOf(deliveryText({ machine, fp: 'c55219e8'.repeat(8), name: machine, body: 'x', replyTo: 'x' }))).map((p) => p.machine + '/' + p.who).join())
" 2>&1)
check_eq "a machine name cannot carry a fingerprint, and folio reads a name that is all one" 'desktop/desktop,desktop/desktop,desktop/desktop,unnamed/unnamed' "$got"

summary peer-shape
