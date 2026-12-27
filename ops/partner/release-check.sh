#!/bin/bash
set -euo pipefail
npm ci
npx tsx --test server/partner/*.test.ts
node ops/partner/verify-host.mjs
npx vite build -c src/portals/partner/vite.config.ts --outDir ../../../dist/partner-site/partners/portal --emptyOutDir
test -s dist/partner-site/partners/portal/index.html
npx wrangler deploy --dry-run -c wrangler.partner.jsonc
