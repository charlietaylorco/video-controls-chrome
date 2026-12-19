# Watchlater 1.1 visual references

## Orange TV

[![Orange TV with a two-line summary on the screen](../icons/watchlater-128.png)](watchlater-tv.png)

The [transparent 1254 × 1254 original](watchlater-tv.png) is the source for the extension icon, toolbar button and Settings header. Keep the original at full resolution. To rebuild the six packaged PNGs on macOS, run this from the repository root.

```sh
for size in 16 24 32 48 64 128
do
  sips --resampleHeightWidth "$size" "$size" docs/watchlater-tv.png --out "icons/watchlater-$size.png"
done
node scripts/check.mjs
```

## What to watch

![One short suggestion and a two-video suggestion at twice normal speed](watchlater-picks-mock.png)

The two videos together take 12 minutes and 36 seconds at 2×. The group fits the five-minute allowance and shows how far it runs past the ten-minute target.

## Temporary notes

![Scratchpad on an unsaved video](watchlater-temporary-notes-mock.png)
![The same temporary text after the video was saved](watchlater-save-notes-mock.png)

Saving a video leaves existing temporary text in memory. **Save notes** opts that text into local autosave. At 340 pixels wide, **Save notes** and **Copy** share a row.

The examples use fictional data from the offline [browser tests](../tests/youtube-speed.browser.cjs). To reproduce them, set `MVS_TEST_OUTPUT` to an existing temporary output directory and run the browser tests named “Summaries picks timed groups” and “Summaries follows the active watch tab”. The resulting files are `picks-1200.png`, `temporary-notes.png` and `save-notes.png`.
