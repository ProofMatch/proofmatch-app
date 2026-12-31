#!/usr/bin/env bash
# Bundle the browser code. Output is committed, so production needs no build step; CI fails if it is stale.
set -euo pipefail
cd "$(dirname "$0")/.."
B="npx esbuild --bundle --minify --format=esm --target=es2022 --log-level=warning"
$B web/app.js --external:/testwallet.js --outfile=app/public/app.js
$B web/testwallet.js --define:global=globalThis --outfile=app/public/testwallet.js
$B web/deal.js --external:/testwallet.js --outfile=app/public/deal.js
$B web/home.js --outfile=app/public/home.js
