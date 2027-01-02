# Queue filters

These screenshots use sample videos from the Chrome browser tests. Open either image at full size to check spacing and wrapping. The same controls appear in the web library.

## Choose categories and lists

Open the funnel beside **In progress**. Keep the panel open while selecting several options. A video matches if it belongs to either chosen category and at least one chosen list. The badge shows two matches out of four queued videos.

![Open filter panel with Design, Science, Shortlist and Later checked](queue-choices.png)

## Remove a filter

Choose **Done**. Tap a pill to remove that filter or reopen the funnel and choose **Clear all**. **Clear matches** removes the visible entries from Up next and keeps the others in place.

![Four removable pills wrap onto two lines above two matching videos](queue-filtered.png)

To check the behavior in the Watchlater build, run the “Summaries queue filters both tabs” browser test in `tests/youtube-speed.browser.cjs` with `MVS_TEST_OUTPUT` set to a writable screenshot directory.
