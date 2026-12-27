#!/usr/bin/env bash
# يبني واجهة التطبيق المضمّنة في نسخة آيفون إلى ios/web (لا تُحفظ في git).
# يشغّله Xcode قبل البناء، ويمكن تشغيله يدويًا.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../../.."
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
command -v npx >/dev/null || { echo "error: يلزم Node.js لبناء الواجهة" >&2; exit 1; }
[ -d node_modules ] || npm ci
VITE_PERSONAL_API=/api/personal npx vite build -c src/portals/personal/vite.config.ts \
  --outDir "$here/web" --emptyOutDir
