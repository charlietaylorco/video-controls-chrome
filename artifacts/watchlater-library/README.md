# Watchlater library controls

These WebKit screenshots show the account controls introduced in [#131](https://github.com/charlietaylorco/video-controls-chrome/pull/131). The tests used temporary accounts and sample videos. Open any image for the full-size capture.

| [Selective import](selective-import.png) | [Conflict review](conflict-review.png) | [Markdown excerpt](markdown-excerpt.png) |
| --- | --- | --- |
| [![One new video selected with Scratchpads and transcripts included](selective-import.png)](selective-import.png) | [![Two speed settings with independent choices for device and cloud values](conflict-review.png)](conflict-review.png) | [![Markdown export of one caption between 0:15 and 1:06](markdown-excerpt.png)](markdown-excerpt.png) |

- **Import** keeps existing videos intact. The selection count and skipped entries stay visible when filtering the backup.
- **Conflict review** shows both values. Changing a preference during review prompts the owner to check the latest copies.
- **Export** includes captions starting in the selected interval and preserves their original timestamps.

## Agent approval

The account owner sees the agent, destination video and proposed Scratchpad text before approving or declining the change.

[![Trail assistant asks to append a note about winter field recordings](agent-approval.png)](agent-approval.png)

For the corresponding browser tests, see [import](../../apps/tests/import.browser.cjs), [sync](../../apps/tests/offline.live.cjs) and [agents and export](../../apps/tests/agents.browser.cjs).
