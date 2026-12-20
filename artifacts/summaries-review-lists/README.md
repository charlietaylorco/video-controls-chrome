# Review and list controls

These screenshots use the offline fixtures in [the Summaries browser tests](../../tests/youtube-speed.browser.cjs). Open the PNGs directly or preview this file in a Markdown viewer.

## Reviewing saved videos

After keeping one video and skipping another, **View kept** opens the saved choices for this review. **Review skipped** goes back to the undecided video.

![Review completion with one kept video and one skipped video](review-kept.png)

**Kept** and **Unwatched** can both be selected. Each count shows how many videos would match if you changed that group while keeping the other filters.

![Combined review and playback filters in the Status menu](review-status.png)

## Organising the library

In **Edit lists**, each pill has a drag handle. The crossed-out eye precedes the name of a hidden list. **New list** and **Done** stay on the right.

![List editing with a hidden Archive and visible drag handles](edit-lists.png)

In **View settings**, the Status and category chevrons line up just before the visibility controls.

![Aligned dropdown chevrons in the toolbar settings](toolbar-chevrons.png)

## Reproduce

Follow the [browser test setup](../../README.md) and set `MVS_TEST_OUTPUT` to an empty directory. Run the following from the repository root with the test environment configured.

```sh
node --test --test-name-pattern='Summaries (combines review|reorders list|toolbar keeps)' tests/youtube-speed.browser.cjs
```

The tests also exercise filtering, reordering with the mouse and keyboard, and restoring the saved order after a reload.
