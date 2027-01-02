#!/usr/bin/env bash
# Run one test suite at low priority. Whole suites take turns across every worktree of the clone.
#   bash tests/run.sh plugins/margin                     the whole suite
#   bash tests/run.sh plugins/margin explorer-markdown   only these test files, no waiting
#   bash tests/run.sh tests/hooks.test.sh
set -euo pipefail
cd "$(dirname "$0")/.."
suite=${1:-}; suite=${suite%/}
[[ $suite =~ ^(plugins/[a-z-]+|tests/[a-z0-9-]+\.test\.sh)$ && -e $suite ]] || { echo "no suite '$suite': give plugins/<name> or tests/<name>.test.sh" >&2; exit 2; }
shift

if [ $# -gt 0 ]; then
  for f; do [ -e "$suite/tests/$f.test.ts" ] || [ -e "$suite/tests/$f.test.tsx" ] || { echo "no test file '$f' in $suite/tests" >&2; exit 2; }; done
  copy=$(mktemp -d); trap 'rm -rf "${copy:?}"' EXIT
  # All plugins: some tests load a neighbour, as chamberlain does primer.
  cp -R plugins "$copy/"
  for t in "$copy/$suite"/tests/*.test.ts*; do
    name=${t##*/}
    case " $* " in *" ${name%.test.ts*} "*) ;; *) rm -- "$t" ;; esac
  done
  nice -n 10 claude plugin test "$copy/$suite"
  exit
fi

case $suite in *.test.sh) cmd=(bash "$suite") ;; *) cmd=(claude plugin test "$suite") ;; esac
# shortcut: no flock on macOS, so suites there do not wait; add a mkdir lock if that hurts.
command -v flock >/dev/null || exec nice -n 10 "${cmd[@]}"
lock=$(git rev-parse --path-format=absolute --git-common-dir)/test-suite.lock
flock -n "$lock" true || echo "waiting: another test suite is running" >&2
# -o: a process the suite leaves behind must not keep the lock.
exec flock -o "$lock" nice -n 10 "${cmd[@]}"
