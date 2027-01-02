# Watchlater on iPhone

These screenshots come from the isolated iPhone 11 Pro integration tests for [#136](https://github.com/charlietaylorco/video-controls-chrome/pull/136). Open a PNG at its original size to check spacing at 375 points wide. The reorder example uses three queued videos.

| Library | Up next | Reorder queue |
| --- | --- | --- |
| ![Scrollable filters beside the filter menu and search button](library.png) | ![Queue tabs and filter menu above the app tabs](up-next.png) | ![Three numbered videos with move menus and drag handles](reorder.png) |

- In Library, swipe the filters. Search and the filter menu stay in reach. Tap search to focus the field and **×** to return to the filter row.
- In Queue, switch between **Up next** and **In progress**. The reorder button appears in the top toolbar when at least two entries in Up next can move.
- In the editor, drag a handle or use **…**. Save enables after the order changes. Filtered-out videos keep their places.

For playback and sync checks, see the [iOS release checklist](../../apps/ios/RELEASE.md).
