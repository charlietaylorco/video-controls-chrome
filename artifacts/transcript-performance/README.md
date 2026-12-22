# Follow playback measurements

Run `node artifacts/transcript-performance/stats.cjs artifacts/transcript-performance/samples.txt` from the repository root to summarize the recorded samples. This needs only Node.js. The final build is 9c71767 and the baseline is 99b9c63.

To repeat the benchmark, use a full Git clone with both revisions, Node 24 and the project’s Playwright Chromium setup. Set `TMPDIR` to a writable scratch directory on the development volume. Run `bash artifacts/transcript-performance/replay.sh`. The script extracts both versions and their offline fixture, alternates three pairs of runs and reports the output directory. Set `TRIALS=1` for a smoke test. Each execution uses fresh browser profiles. The sidebar runs on the optimized version only.

The host was an Apple M1 with 8 GB RAM and an initial 1 minute load of 2.62. These were sequential, offline headless Chromium 159 runs with the unpacked extension, a 1200 × 820 viewport, a silent PCM media fixture at 2× and synthetic captions every two seconds. Other system activity was uncontrolled. There was no live video decoding or network traffic. The first run included the older a5c4610 build without following as context. The first probe could not background the page by switching tabs. Subsequent probes also simulated the document.hidden signal.

The before and after comparison used 99b9c63 and 9c71767, three fresh profiles each. Opening measures from clicking Transcript through stored data retrieval, layout and two animation frame callbacks. It approximates display time. For each transcript size we separated each profile’s first open from four repeats.

| Captions | Opens per version | Before median (range) ms | After median (range) ms | Median change ms |
|---|---|---|---|---|
| 900 first | 3 | 32 (27–33) | 26 (26–28) | −6 |
| 900 repeat | 12 | 43.5 (38–48) | 27.5 (25–29) | −16 |
| 3,600 first | 3 | 97 (87–104) | 37 (28–37) | −60 |
| 3,600 repeat | 12 | 96.5 (87–100) | 29.5 (25–42) | −67 |

For the 3,600-caption transcript, long tasks were observed on 12 of 12 repeat opens before and 0 of 12 after. The optimized version added 75 grouping elements. Deferred layout can move work to scrolling. A separate browser regression test checked long forward and backward jumps, including Chromium scroll anchoring.

During playback the Summaries page produced 969 animation frame intervals across three 5.4 s samples after the change. The largest rounded interval was 17 ms in each trial, the same as the closed control. Before, the largest intervals were 33, 17 and 17 ms. No long tasks during those intervals in either version. These are UI frame intervals. They do not measure video frame drops. The median total page script time was 20.04 ms (19.34–20.69) per 5.4 s with following versus 13.54 ms (13.03–15.59) closed, an increase of 6.50 ms. The overall page task metric varied too much for a general CPU claim. Playback checks still run on a visible paused player so a seek updates the highlight.

The sidebar probe alternated two open and two closed 4.2 s samples on the optimized version. Maximum UI frame gap was 17 ms for all four. There were 17 playback message round trips with the transcript open (0.6–2.0 ms each including asynchronous waiting, excluding the tab lookup), zero with it closed. See sidebar.jsonl.
