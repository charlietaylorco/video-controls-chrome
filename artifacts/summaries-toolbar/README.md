# Summaries toolbar and Review menus

These screenshots use the offline browser tests’ sample library. Open a screenshot at full size to check spacing and alignment.

## Sorting a filtered list

![Sort menu next to search with Shortlist active](toolbar-list-sort.png)

In the three-column Ocean view, the sort icon stays beside search. The menu shows the selected order. Changing the order keeps the Shortlist filter in place.

![Accent dot on the keyboard-focused sort icon](toolbar-sort-dot.png)

The dot appears for every order except **Saved · newest first**. The outer ring shows keyboard focus. Switching back to the default clears the dot.

## Reviewing a date range

![All time menu in Review with counts and a checkmark](review-period.png)

The date menu aligns with the right edge of the control. Choosing **Today** in this sample narrows the eight videos to two and returns focus to Review.

## Reproducing the views

Run the [browser tests](../../tests/youtube-speed.browser.cjs) with `MVS_TEST_OUTPUT` set to a writable directory. The tests named **Summaries toolbar keeps filters in line** and **Summaries Review preserves decisions across save periods** produce the screenshots above. Counts for calendar periods can vary by date.

## Earlier toolbar layout

[Original toolbar with the Library button](toolbar-lists.png) shows the layout before the tools moved into View settings.
