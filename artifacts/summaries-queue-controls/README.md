# Summaries queue and card controls

These screenshots show the controls shipped in [PR #94](https://github.com/charlietaylorco/video-controls-chrome/pull/94) for version 1.16.0. They use offline sample videos. Open this file in a Markdown viewer or open any PNG at its original size.

## Card controls

The right edge anchors all three rows. Each 18px icon sits in a 28px button with a 5px gap. Opening a player adds Close on the left, keeping Expand and Theatre in place.

![Grid card with Queue to the left of Category and filing controls on the right](grid.png)

Compare the highlighted button in expanded view and Theatre. Reader, Raindrop and Downie move below the player while it is open.

![Expanded view with the collapse control highlighted](expanded.png)

![Theatre view with the screen control highlighted](theatre.png)

Use **More** in the footer to pin up to two shortcuts. The queue position stays visible on the left.

![Queued video with Keep idea and Read instead pinned before Archive and Delete](pinned.png)

## Queue placement

Under **Settings → Reader & Recent saves**, choose where a click adds a video. New installations start with the bottom of the queue.

![Add to queue preference set to Bottom of queue](queue-preference.png)

Hover over Add to queue for 400 ms or focus it and press **↓**. The menu marks the current default. Either choice applies to this video only.

![Add to top and Add to bottom menu](add-to-queue.png)

Hover over a queued row or focus its handle. The arrows above and below the handle move the item to either end. **Home** and **End** do the same from the handle.

![Queue showing both move buttons on the middle item](queue-moves.png)
