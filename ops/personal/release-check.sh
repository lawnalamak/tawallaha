#!/bin/bash
set -euo pipefail
npm ci
npm run typecheck
npx tsx --test e2e/personal/*.unit.ts
npx wrangler deploy -c wrangler.personal.jsonc --dry-run
test -s dist/personal-site/app/index.html
