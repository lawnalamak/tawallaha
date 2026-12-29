# Xcode build step: a release build (the one that is archived for the store) takes the live web
# files only, never the made-up preview data.
[ "$CONFIGURATION" = "Release" ] || exit 0
grep -q '"flavor":"live"' "$SRCROOT/App/public/build.json" 2>/dev/null && exit 0
echo "error: the web files are not the live build. Run: npm run sync:live"
exit 1
