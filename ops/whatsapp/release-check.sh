#!/usr/bin/env bash
# Same gates as the pinned WhatsApp build. No deployment or real outbound messages.
set -euo pipefail
npm ci --ignore-scripts
npm run typecheck
node_modules/.bin/tsx --test server/wa-personal-link.test.ts server/wa-partner-otp.test.ts server/wa-dialect-counts.test.ts
node_modules/.bin/wrangler deploy -c wrangler.tawallaha.jsonc --dry-run
