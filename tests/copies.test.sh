#!/usr/bin/env bash
# Files the plugins copy from margin stay byte for byte equal: each plugin is cached on its own.
#   bash tests/copies.test.sh
set -uo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
. "$REPO/tests/lib.sh"

for p in folio primer ballot herald chamberlain colophon; do
  check "palette.ts copy in $p identical to margin" cmp -s "$REPO/plugins/margin/hooks/palette.ts" "$REPO/plugins/$p/hooks/palette.ts"
done
check "markdown.ts copy in folio identical to margin" cmp -s "$REPO/plugins/margin/hooks/markdown.ts" "$REPO/plugins/folio/hooks/markdown.ts"

summary copies
