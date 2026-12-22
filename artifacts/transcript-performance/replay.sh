#!/bin/bash
set -eo pipefail
A=artifacts/transcript-performance
: "${TMPDIR:?Set TMPDIR to a writable scratch directory}"
D=$(mktemp -d "$TMPDIR/follow-replay-XXXXXX")
echo "Saving samples in $D"
export PLAYWRIGHT_MODULE=${PLAYWRIGHT_MODULE:-$(node -p 'require.resolve("playwright")')}
for version in before after; do
  mkdir "$D/$version"
  ref=99b9c63
  if [ "$version" = after ]; then ref=9c71767; fi
  git archive "$ref" -- '*.js' '*.html' '*.css' manifest.json icons tests/youtube-speed.browser.cjs | tar -x -C "$D/$version"
done
sed 's@^const extension = .*@const extension = process.env.EXTENSION;@' "$D/after/tests/youtube-speed.browser.cjs" > "$D/base.cjs"
cat "$D/base.cjs" "$A/probe.cjs" > "$D/measure.cjs"
for ((i=0;i<${TRIALS:-3};i++)); do
  for version in before after; do
    LABEL="$version" EXTENSION="$D/$version" node --test --test-reporter=spec --test-name-pattern="measure caption following" "$D/measure.cjs"
  done
done | tee "$D/repeat.txt"
node "$A/stats.cjs" "$D/repeat.txt"
node "$A/sidebar.cjs" "$D/base.cjs" > "$D/sidebar.cjs"
EXTENSION="$D/after" node --test --test-reporter=spec --test-name-pattern="modified title click" "$D/sidebar.cjs" | tee "$D/sidebar.txt"
