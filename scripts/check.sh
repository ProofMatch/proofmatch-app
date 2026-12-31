#!/usr/bin/env bash
# The TEST half of the work loop: everything that must be green before anything ships.
#   npm run check          offline checks, run in parallel
#   npm run check -- live  also runs the real browser flow on testnet (needs PROOFMATCH_* env, see README)
set -uo pipefail
cd "$(dirname "$0")/.."
L=$(mktemp -d); names=(); pids=()
run() { names+=("$1"); ( eval "$2" ) > "$L/$1" 2>&1 & pids+=($!); }
run app       "npm test"
for p in 0 1 2 3; do run "ui-$p" "PART=$p node scripts/ui.js"; done
run bundle    "cp -R app/public $L/before && ./scripts/build.sh && diff -r $L/before app/public"
run audit     "npm audit --audit-level=high"
[ "${1:-}" = live ] && run live "node scripts/e2e.js"
bad=0
for i in "${!pids[@]}"; do
  if wait "${pids[$i]}"; then echo "ok    ${names[$i]}"; else echo "FAIL  ${names[$i]}"; tail -40 "$L/${names[$i]}"; bad=1; fi
done
exit $bad
