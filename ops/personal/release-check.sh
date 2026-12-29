#!/bin/bash
set -euo pipefail
npm ci
npm run typecheck
npx tsx --test e2e/personal/*.unit.ts
# Exercise the actual portal contract with in-memory workers and intercepted mail/AI.
# Extract only the pinned portal sources. Never switch the personal release checkout.
(
  partner_ref=06ef385b9f42da7c169fdefc7ae614882abd92c7
  partner_dir=$(mktemp -d "$PWD/.partner-bridge.XXXXXXXX")
  trap 'rm -rf -- "$partner_dir"' EXIT
  if ! git cat-file -e "$partner_ref^{commit}" 2>/dev/null; then
    git fetch --no-tags --depth=1 origin "$partner_ref"
  fi
  git archive "$partner_ref" server/partner shared src/portals/partner | tar -x -C "$partner_dir"
  npx tsx ops/personal/check-partner-bridge.ts "$partner_dir"
)
npx wrangler deploy -c wrangler.personal.jsonc --dry-run
test -s dist/personal-site/app/index.html
