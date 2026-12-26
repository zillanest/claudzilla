#!/usr/bin/env bash
# The shipped palettes hold only known keys, and Light reads on white.
#   bash tests/palettes.test.sh
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
. "$REPO/tests/lib.sh"

check "Dark and Light palettes" env NODE_NO_WARNINGS=1 node --experimental-strip-types "$REPO/tests/palette-contrast.mjs"

summary palettes
