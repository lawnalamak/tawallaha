#!/usr/bin/env bash
# Exercise the exact cross-account WhatsApp release with simulated providers and no deployment.
set -euo pipefail
ref=686e8d83bb2880e3c30beaefce8eddab825830bc
git fetch --no-tags --depth=1 origin "$ref"
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT
git archive "$ref" | tar -x -C "$dir"
(
  cd "$dir"
  npm ci --ignore-scripts
  env -i PATH="$(dirname "$(node -p process.execPath)"):$PATH" HOME="$dir" bash -ec '
    npm run typecheck
    node_modules/.bin/tsx --test server/wa-personal-link.test.ts server/wa-partner-otp.test.ts server/wa-dialect-counts.test.ts
  '
)
