#!/usr/bin/env bash
# فحوص تطبيق آيفون على لينكس: نواة Swift والواجهة المضمّنة في WebKit أمام الخادم الحقيقي محليًا.
# ليست محاكي آيفون. تحتاج: swiftc و `npx playwright install webkit`.
#   e2e/personal/ios/run.sh                 # خادم هذا الفرع
#   TW_SERVER_DIR=/path/to/release e2e/personal/ios/run.sh   # خادم نسخة أخرى
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
server_dir=${TW_SERVER_DIR:-$root}
swiftc=${SWIFTC:-swiftc}
work=$(mktemp -d)
port=${TW_PORT:-8787}
# مجموعة عمليات مستقلة للخادم، تُوقف كلها عند الخروج ولا يبقى منه شيء.
trap '[ -n "${pid:-}" ] && kill -- -"$pid" 2>/dev/null || true; rm -rf "$work"' EXIT

# الحارنس من هذا الفرع، وشيفرة الخادم من المجلد المطلوب.
if [ "$server_dir" != "$root" ]; then
  mkdir -p "$server_dir/e2e/personal/ios"
  cp "$here/server.ts" "$server_dir/e2e/personal/ios/server.ts"
fi
(cd "$server_dir" && exec setsid node --import tsx e2e/personal/ios/server.ts "$port") >"$work/server.log" 2>&1 &
pid=$!
for _ in $(seq 1 100); do grep -q ready "$work/server.log" && break; sleep 0.2; done
grep -q ready "$work/server.log" || { cat "$work/server.log"; exit 1; }

core="$root/src/portals/personal/ios/Tawallaha/Core/BridgeCore.swift"
"$swiftc" -parse-as-library -warnings-as-errors "$core" "$here/core-test.swift" -o "$work/core-test"
"$swiftc" -parse-as-library -warnings-as-errors "$core" "$here/bridge-host.swift" -o "$work/bridge-host"
# طبقة الواجهة لا تُبنى دون SDK آبل: يُفحص تركيبها فقط.
"$swiftc" -parse "$root"/src/portals/personal/ios/Tawallaha/*.swift "$root"/src/portals/personal/ios/TawallahaUITests/*.swift

export TW_SERVER="http://127.0.0.1:$port"
"$work/core-test"

"$root/src/portals/personal/ios/build-web.sh" >/dev/null
TW_BRIDGE_HOST="$work/bridge-host" npx playwright test -c "$here/playwright.config.ts" --reporter=line
