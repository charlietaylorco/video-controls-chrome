# Video tools and playback in Summaries

These reference images come from the unpacked extension running against local test data. Open each image at full size to check spacing and alignment.

## Expanded video

![Expanded thumbnail and a panel with Chat, Scratchpad and Transcript open](transcript.png)

The horizontal handle below the video changes its height. The vertical handle sets the panel width. The panel’s × hides the tools and leaves the video expanded. The dividers between tools resize the open sections.

## Review

![Review with a summary, Chat and Scratchpad visible together](tools-review.png)

The tools stack below the summary. Look for enough space to scroll the text while the review controls stay visible.

## Reordering the toolbar

![All videos lifted over the third row in the toolbar settings](drag.png)

The lifted row stays horizontally aligned with its neighbours. The other rows make space at the destination.

## Reproduce

From the project root with the browser test prerequisites in the main README, set `MVS_TEST_OUTPUT` to an existing output directory and run

```sh
node --test --test-name-pattern='Summaries (shows saved transcripts|shares resizable chat|drag stays)' tests/youtube-speed.browser.cjs
```

The tests use a local sample library and generate these screenshots along with additional layouts. The illustrated media is a placeholder.
