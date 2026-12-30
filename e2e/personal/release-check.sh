#!/bin/bash
# يفحص نسخة إصدار مع ما في هذا الفرع (الهوية والإصلاحات) في مجلد مؤقت معزول.
# لا يغيّر أي فرع ولا يرفع شيئًا ولا يتصل بالإنتاج ولا يحتاج مفاتيح.
#
#   git fetch origin release/personal-web
#   bash e2e/personal/release-check.sh FETCH_HEAD          الإصدار + هذا الفرع + الرقعة
#   bash e2e/personal/release-check.sh FETCH_HEAD --as-is  الإصدار وحده كما هو
set -euo pipefail
root=$(git rev-parse --show-toplevel)
ref=$(git -C "$root" rev-parse --verify "${1:?اكتب رقم نسخة الإصدار}^{commit}")
patch=$root/docs/portals/personal/release/personal-web-availability.patch
work=$(mktemp -d)
tree=$work/tree

if [ "${2:-}" = --as-is ]; then
  commit=$ref
else
  # دمج تجريبي في الذاكرة فقط؛ يتوقف عند أي تعارض.
  merged=$(git -C "$root" merge-tree --write-tree "$ref" HEAD)
  commit=$(git -C "$root" -c user.name=check -c user.email=check@localhost \
    commit-tree "$merged" -p "$ref" -p HEAD -m 'release check (not pushed)')
fi
git -C "$root" worktree add -q --detach "$tree" "$commit"
trap 'git -C "$root" worktree remove --force "$tree"; rmdir "$work"' EXIT
ln -s "$root/node_modules" "$tree/node_modules"
cd "$tree"

if [ "${2:-}" != --as-is ]; then
  # رقعة دخلت الإصدار من قبل لا تُطبق ثانية.
  git apply --reverse --check "$patch" 2>/dev/null || git apply "$patch"
  mv e2e/personal/release/availability.spec.ts e2e/personal/release/availability.pw.ts
fi

npm run typecheck
npx tsx --test --test-timeout=200000 --test-force-exit e2e/personal/*.unit.ts
npx wrangler deploy -c wrangler.personal.jsonc --dry-run
npx playwright test -c e2e/personal/playwright.config.ts --reporter=line
