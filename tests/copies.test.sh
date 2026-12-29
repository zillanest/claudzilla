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
# The lines of a script's array, its export's name aside.
script_of() { sed -n "/^export const $2 = \[\$/,/^\]\.join/{/^export/d;p;}" "$1"; }
show="$(script_of "$REPO/plugins/chamberlain/hooks/folder.ts" SHOW_FOLDER_SH)"
check "folder script in chamberlain identical to margin" test -n "$show" -a "$show" = "$(script_of "$REPO/plugins/margin/hooks/explorer-load.ts" SHOW_IN_FOLDER_SH)"

summary copies
