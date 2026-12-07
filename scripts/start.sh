#!/bin/sh
# Container entrypoint: load the attester key from PROOFMATCH_SECRET into a stellar CLI identity, then run the server.
set -eu
: "${PROOFMATCH_SECRET:?set PROOFMATCH_SECRET to a funded testnet secret key}"
printf '%s\n' "$PROOFMATCH_SECRET" | stellar keys add "${PROOFMATCH_SOURCE:-proofmatch-deployer}" --secret-key >/dev/null 2>&1
unset PROOFMATCH_SECRET
echo "attester $(stellar keys address "${PROOFMATCH_SOURCE:-proofmatch-deployer}")"
exec node app/server.js
