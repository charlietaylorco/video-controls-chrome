# Queue interstitial

These screenshots show the end of a queued video in theatre mode after [#98](https://github.com/charlietaylorco/video-controls-chrome/pull/98). Open this README in a Markdown viewer or open each PNG at its original size. The player background and video details come from the offline browser fixture.

## Desktop · 1200 × 740

The top row of actions applies to the finished video. The thumbnail, channel and duration below it describe the next one. The ring around the play icon shows the remaining time.

![The translucent panel with labelled save actions and a five-second countdown](interstitial-1200.png)

## Narrow window · 390 × 740

The three save buttons keep their icons and accessible names. Archive and Delete keep their text labels.

![The narrow panel with the same five actions in one row](interstitial-390.png)

## Short window · 640 × 320

The tighter spacing and single-line title leave room for both playback controls.

![The short panel with the entire control row visible](interstitial-640.png)

The browser test “Summaries queue interstitial fits theatre and narrow players” in `tests/youtube-speed.browser.cjs` captures these views when `MVS_TEST_OUTPUT` is set.
