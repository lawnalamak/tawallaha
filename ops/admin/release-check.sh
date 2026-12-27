#!/bin/bash
set -euo pipefail
(cd src/portals/admin && npm ci && npm test && npm run build -- --base=/admin/ --outDir ../../../dist/admin-site/admin && cd server && npm run typecheck && npm test)
(cd ops/admin && npm install --ignore-scripts --no-save --no-package-lock esbuild@0.28.2 miniflare@4.20260329.0 zod@4.6.7)
node ops/admin/verify-store.mjs
node ops/admin/verify-host.mjs .
node ops/admin/verify-source.mjs .
npx --yes wrangler@4.79.0 deploy --dry-run --config wrangler.admin.routes.jsonc
test -s dist/admin-site/admin/index.html
