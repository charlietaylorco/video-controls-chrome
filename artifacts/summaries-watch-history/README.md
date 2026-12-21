# Watch history and viewing insights

These screenshots use fictional playback sessions from the offline browser tests for [#100](https://github.com/charlietaylorco/video-controls-chrome/pull/100). Open this file in a Markdown viewer or open the PNGs directly.

## Watching

Open **View settings → Insights → Watching**. The first screen puts elapsed playback time in context. The annual comparison projects the selected daily average over 365 days.

![Seven days of sample playback with the busiest day highlighted](history-dark.png)

## Playback detail

Expand **Playback speed and time of day** to compare media duration with time spent watching. The hourly chart shows when the sessions took place.

![Content played, average speed, time saved, simultaneous playback and viewing by hour](history-detail.png)

## Session history

Choose a bar or channel to see the sessions behind the total. This example filters by channel and Queue, with one session expanded to show the playhead range, speed and elapsed time.

![Queue sessions for Studio, in reverse chronological order](history-sessions.png)

## Narrow window

The 30-day view shows how the totals and calendar fit a narrow window.

![A 30-day calendar with the headline and key metrics stacked](history-narrow.png)

To reproduce these views, run the browser test “Summaries watch history drills into days, filters replays and controls recording” in `tests/youtube-speed.browser.cjs` with `MVS_TEST_OUTPUT` set to the desired output directory. The fixture dates are relative to the test date.
