#!/usr/bin/env bash
# يوقّع AAB بمفتاح الرفع من أسرار GitHub. دون الأسرار الأربعة تبقى الحزمة غير موقعة.
set -euo pipefail
aab=$1
keys=(ANDROID_UPLOAD_KEYSTORE_B64 ANDROID_UPLOAD_STORE_PASSWORD ANDROID_UPLOAD_KEY_ALIAS ANDROID_UPLOAD_KEY_PASSWORD)
missing=()
for key in "${keys[@]}"; do
  [ -n "${!key:-}" ] || missing+=("$key")
done
if [ "${#missing[@]}" -eq "${#keys[@]}" ]; then
  echo "unsigned: no upload key secrets"
  exit 0
fi
if [ "${#missing[@]}" -gt 0 ]; then
  echo "missing secrets: ${missing[*]}" >&2
  exit 1
fi
umask 077
store=$(mktemp "${RUNNER_TEMP:-/tmp}/upload.XXXXXX")
trap 'rm -f "$store"' EXIT
printf '%s' "$ANDROID_UPLOAD_KEYSTORE_B64" | base64 -d > "$store"
jarsigner -keystore "$store" -storepass:env ANDROID_UPLOAD_STORE_PASSWORD \
  -keypass:env ANDROID_UPLOAD_KEY_PASSWORD "$aab" "$ANDROID_UPLOAD_KEY_ALIAS" >/dev/null
jarsigner -verify "$aab" | grep -q 'jar verified'
echo "signed"
