# Minimal Video Speed

Control playback speed on HTML5 videos, including embedded players. Hover a video for speed controls, picture-in-picture and save actions. The toolbar button opens **Summaries**. Reader, Raindrop and the hosted Watchlater site are optional.

[Load in Chrome](#load-in-chrome) · [Watchlater on the web and iOS](#watchlater-on-the-web-and-ios) · [Backups](#backup-and-restore) · [Exports](#export-selected-content) · [API and MCP](apps/README.md#connecting-an-agent) · [Development checks](#development-checks)

## Watchlater on the web and iOS

[Open Watchlater](https://watchlater-library.charlie-36f.workers.dev/) to create an account. Open **Account → Upload backup** to bring your encrypted `.mvsbackup` file across. Use its own password, review the counts and choose a complete restore or just the missing videos you want. On iPhone or iPad, the same actions are in **More**.

The web and iOS apps share an encrypted library. The Chrome and Helium extension keeps its existing local profile. You choose when to transfer it. Restoring a web backup into Chrome works in the other direction too. The older Recent saves website and its pairing are separate.

In the extension, choose **Settings → Video overlay → Save videos to**. **Local extension** is the default. **Web app** uses the web library and its own OpenAI key, even without a local key. With **Both**, a normal sparkle click reads YouTube captions once and each library generates its own summary automatically. This can use credits twice. Command-click or Ctrl-click saves without requesting a summary at either destination.

For web summaries, sign in to Watchlater in the same browser profile and add your OpenAI key under **View settings → your username → Web connections**. The sparkle reuses a library tab or opens one in the background. Leave it open while the summary runs. The extension sends the video ID, title, channel and duration. When the web app needs captions, the extension reads them in a temporary YouTube tab and sends the timed transcript. The app handles generation and encrypted sync. Local notes, chats and API keys stay in the extension.

The setting only affects future sparkle clicks. If setup or captions are missing, the video stays saved. Available captions from a normal save are kept even before you add a web key. For an earlier save, click **Generate summary** on the web card and confirm the caption request if prompted. Existing web summaries are preserved. If one destination fails, the other save stands.

See the [product, setup and release guide](apps/README.md), [privacy and recovery help](https://watchlater-library.charlie-36f.workers.dev/privacy.html) and [agent guide](https://watchlater-library.charlie-36f.workers.dev/agents.html).

## Controls

- The controls appear only while the pointer is over a video
- Moving across the video previews the configured speeds. A small **Preview** label shows the temporary rate when it differs from the saved speed. Moving out of the band or switching away restores the previous speed. A speed chosen in the player during preview takes precedence.
- `-` decreases playback speed by the configured overlay step for that specific video
- `1x`, `2x`, `3x` jump that video to preset speeds
- `+` increases playback speed by the configured overlay step for that specific video
- On YouTube `/watch` pages, `Shift+,` / `Shift+.` decrease/increase speed by `0.25x`, including beyond `2x`, within the extension's `0.01x`–`16x` limits. These keys adjust the current watch player even in fullscreen; typing in search, comments, or note fields keeps its normal behavior. The overlay's configurable step stays separate.
- The picture-in-picture button toggles PiP for that specific video when the site allows it
- The speed readout shows the current saved speed for that video
- The Downie icon opens the current video or page in Downie when possible
- The cloud icon saves YouTube videos and embeds to Raindrop.io with your optional default tags and collection (Unsorted by default), and highlights videos already saved by the extension
- On X/Twitter, the separate download-to-tray icon saves the highest-resolution complete MP4 exposed by that player, using bitrate to break ties. It verifies both audio and video tracks before downloading and never silently falls back to a lower quality

## Local YouTube summaries in Helium

Watchlater hides chapter timestamps and ranges in summary bullets, including older saves. When a caption matches a point, its clickable timestamp appears at the end. You don’t need to regenerate saved summaries.

Click the sparkle on a YouTube card or player to save the video. On YouTube watch pages and single-video YouTube embeds on other websites, this also opens the Chromium sidebar with progress and the finished summary. This includes privacy-enhanced embeds on `youtube-nocookie.com`. Clicking again reopens the same save without another Luna request. On feeds, search results and Shorts, saving leaves the sidebar alone.

**Command-click the sparkle** (Ctrl-click also works) to save a video without opening the sidebar, fetching captions or using API credits. Find these videos in **Summaries → Status → Saved only**. Like All videos, this filter respects hidden lists. Select a hidden list to see its videos. Choose **Generate summary** on the card or in the sidebar when you want to use credits. Saving again leaves existing summaries intact.

In **Settings → Prompts**, expand **Summary** or **Chat with** to edit the instructions. Choose **Save prompt** or press Cmd-Enter. **Restore default** previews the original instructions until you save. Each prompt is stored in this browser and sent only with matching requests. Summary edits apply to new or regenerated summaries. Chat edits apply from the next question. English summary instructions, timestamp matching, chat citation rules and the separate analysis step stay in place.

An open sidebar follows the active YouTube watch page in its own window. Following a link, going back or switching to another watch tab shows that video’s saved summary and notes. Click a summary point, highlight or chat timestamp in the sidebar to jump within the matching YouTube player. The page stays open and playback keeps its current play or pause state. Cmd-click or Ctrl-click opens the timestamp in a separate tab. A different video also opens in a separate tab. For an unsaved video, choose **Save to Summaries** to generate a summary. Browsing alone never saves a video or calls Luna.

A highlighted sparkle means the video is in your local library. Hover it for 300 ms or focus it and press **ArrowDown** for a preview. Move into the preview to scroll or select text. Choose **Lists** to check or uncheck any of your existing lists. Changes save immediately. Press Escape to return to the preview. It shows the category and updates as a summary finishes. Clicking the sparkle dismisses the preview until you hover again or request it with the keyboard. Hovering reads the matching local entry and list choices without requesting captions or calling Luna.

A red slashed sparkle means you previously deleted this video from Summaries. Each deletion leaves a local marker keyed by video ID. Markers have no fixed count limit. They contain no title, summary or notes. Clicking the sparkle again clears the marker and requests a new summary. The Reader bookmark tracks its own history separately.

Choose **Summaries ↗** in the sidebar to open the saved video in the expanded view. It reuses the Summaries tab in that window. When the watch position is available, the player opens at the second you clicked. With autoplay off, press YouTube’s **Play** button to continue. The original tab stays open until the video plays in Summaries. An ad pauses the original audio, and pinned tabs stay open. Switching back to YouTube or leaving the expanded view cancels the automatic close.

Press **Escape** to return to your library with the same search, filters and layout. If the video isn’t saved, the link just opens the library.

Open the library from the extension toolbar button or the floating sparkle on YouTube. **Add video** accepts a link. The notepad icon above the summary opens Scratchpad inside Summaries and places the cursor in the notes. Hide or move the sparkle in **Settings → Video overlay**.

**Scratchpad** opens from the bottom of the sidebar. An unsaved video gets a blank **Temporary** pad. Its text stays in memory until you leave the video or close the sidebar. If you save the video while typing, you can still copy the text. Choose **Save notes** to keep it. If another window already saved notes, copy your text before switching to the saved pad.

On saved videos, notes autosave per video in this browser, including while Luna is working. Copy them to paste into Reader yourself. Notes stay out of prompts, hover previews, cloud sync and external saves. Regenerating keeps them. Deleting a summary also deletes its scratchpad, captions and conversation. If another window changed the notes, copy your draft before choosing **Reload notes**.

In Summaries or Review, press **⌘Enter** on Mac or **Ctrl+Enter** elsewhere to open Scratchpad and start a new line at the current playback time. This works with the video focused, including in expanded view and theatre mode. Playback continues if the video is playing.

While writing in Scratchpad, the same shortcut or the **Timestamp** button inserts the time at the cursor. The YouTube sidebar uses the matching watch tab. You can also type times yourself, even without captions. Click a time like **4:29** or **1:02:03** to jump there. Edit the digits like any other text to change where the link goes. Copy keeps the times as plain text.

At the end of your notes, a timestamp can also show a suggestion from nearby saved captions. Press **Tab** to accept it or **Escape** to dismiss it. Typing your own note also dismisses it. Only accepted suggestions are saved.

Choose a mode in **Settings → Summaries → Scratchpad suggestions**. Changes apply to the next timestamp.

- **Local excerpt** (default) picks a short phrase on this device without an API call.
- **AI main point** asks GPT-6 Luna for one sentence about the idea you marked. Luna starts with the caption at your timestamp and what you just heard. It can draw on several minutes of the same discussion to name what “it” refers to, explain a reason or capture a qualification. It should stop at a change of subject and skip the suggestion if there’s no clear point.

**Timestamp focus** sets how much recent speech both modes use to identify the point you marked. The default is **25 seconds** before your timestamp. Choose 1–60 seconds, or **0** to turn suggestions off. Both modes can use up to three seconds of following captions to finish a thought. Adding a timestamp never fetches a new transcript. You can leave **Show transcript** off.

**AI context is automatic.** You can keep the 25-second focus and still get up to eight minutes of context before your timestamp and two minutes after. Changing the focus length leaves that range unchanged. Luna uses the surrounding captions only to clarify the point you marked. Dense transcripts keep the closest captions first.

In AI mode, each eligible timestamp makes one request through the native helper. It sends OpenAI the title, timestamp and surrounding saved captions. Your notes and chat stay private. More context can use more API credits, even if you dismiss the suggestion. You can keep typing while you wait. If the request fails, the timestamp stays in place and the helper does not retry.

This experiment runs in regular Helium windows on macOS. Each browser profile keeps a separate IndexedDB library with no automatic expiry. Deletion affects that entry alone. Clearing extension data or uninstalling can erase the library. [Export a backup](#backup-and-restore) before switching profiles or uninstalling.

Use the bookmark, cloud or download button on a card or in the sidebar to save the video to Reader, save it to Raindrop or open it in Downie. Those actions omit the local summary and category. A filled bookmark opens the saved video in Reader.

### Chat with video

Choose the speech bubble on a Summaries card or expand **Chat with video** above **Scratchpad**. You can keep both open in Summaries, Review and the sidebar. Drag the divider above Scratchpad to change the split. In Review and the sidebar, drag above Chat to make more room for the summary. Focus a divider and use ↑ or ↓ to resize, or double-click to reset. Select text in a summary in either view or in Review and choose **Ask about this** to attach the passage. You can remove the quote or edit your question before sending. Suggested questions fill the composer. Press Enter to send, Shift+Enter for a new line or Escape to close chat.

You can draft a follow-up while Chat is thinking or streaming an answer. **Send** returns when the answer finishes or stops. Press Enter then to send your draft. If the answer stops or fails, Chat restores your original question only if you haven’t started a new draft.

The picker beside **Send** shows the model generation and reasoning effort. Choose GPT-6 Luna, GPT-6.1 Terra, GPT-6.2 Sol or GPT-6.3 Astra and set Low, Medium, High, X-high or Max. Chat starts with GPT-6 Luna at Low for speed. Higher reasoning levels allow more time and tokens and can cost more. Model availability depends on your API project.

Changes apply to your next question across Summaries, Review and the sidebar in this browser. They leave summary generation and earlier answers alone. Each answer shows the model and effort used for that turn. Use Tab to move between the model and effort controls, arrow keys to change a selection, and Enter to return to your question.

Each sent question uses OpenAI credits. The selected model streams an answer using the video details, summary, available captions, attached passage and up to eight recent exchanges for this video. Scratchpad text stays private. The model is asked to label general knowledge **Additional context**. It has no live web access. Timestamp links come from the cited caption passages. Use them to check the answer against the video.

New and regenerated summaries use English. Watchlater checks the language of each caption batch locally. It sends non-English or uncertain batches to Luna for translation before saving an English transcript with the original timestamps. Translation uses extra API credits. Longer transcripts can require several requests. Existing saves stay as they are until you regenerate them.

For an older save without cached captions, the first question retrieves and, if needed, translates captions without regenerating the summary. If captions are unavailable, choose **Retry** or **Ask using summary only**. **Transcript excerpts** means that the video exceeds 60,000 characters and only selected passages are sent, including matches for your question and samples from across the video.

**Stop generating** cancels the request and discards the partial reply. Usage already incurred can still be billed. Completed conversations persist locally per video across both views. Under each answer, choose **Copy** to copy the text, **Scratchpad** to append it to your notes or **Takeaway** to edit and save it. **Clear conversation** removes the chat while keeping captions, notes and saved takeaways. Deleting the video removes its local chat, captions and scratchpad. Saved takeaways remain.

### Watching from the library

Press **⌘⇧Y** on Mac or **Ctrl+Shift+Y** elsewhere to open Summaries in your browser. The shortcut brings an existing tab forward without reloading it. Change the binding in `chrome://extensions/shortcuts` under **Open Watchlater Summaries**.

Press **?** in Summaries or Settings to look up a key or action. It also works while the embedded video has focus. Text fields keep the question mark for typing. You can also choose **Keyboard shortcuts** in Settings or the Summaries **View settings** menu.

**View settings** (the sliders icon) remembers one, two or three columns. On wide screens, the one-column layout places a full-width thumbnail above the video details in the left pane, with the summary on the right. Two columns is the default. Narrow windows show fewer columns until there’s room again.

Drag any divider to resize every video and summary together. The split is remembered across sessions. You can also focus the divider and use ← or →. Hold Shift for larger steps. Double-click or press Enter to restore the original width. Escape cancels a drag.

Use **View settings → Colour theme** to pick Graphite (the default), Ocean, Iris, Ember or Olive. **Auto** follows the extension’s appearance setting. **Light** and **Dark** override it for Summaries, Review and the sidebar.

Summaries, Review, the sidebar and sparkle previews use Cornelius Sans when it’s installed locally. They fall back to their usual fonts on other devices. The extension never downloads the font.

Click a video title in the Summaries grid or the screen icon at the right of the title to open **Theatre mode**. Cmd-click or Ctrl-click the title to open YouTube in a new tab with the matching sidebar. The title keeps the selected timestamp while the player is open. In Review, a plain title click opens YouTube with the sidebar.

Choose **Watch here** on a thumbnail or click a timestamp to start a video. Autoplay is on by default across the library, expanded view, theatre mode, Review and the queue. If you previously set queue autoplay, Summaries keeps that choice for all these players.

YouTube may leave autoplayed videos out of your [watch history](https://support.google.com/youtube/answer/95725). Turn off **Settings → Summaries → Autoplay videos in Summaries** to start each video with YouTube’s **Play** button. This can help YouTube record the view when you’re signed in with history enabled. Summaries tracks its own watch history separately.

Changing autoplay leaves open players alone. Once the video is loaded, timestamps in the summary, highlights, Chat and Transcript jump within that same player, including in Review. Playing videos keep playing and paused videos stay paused. Cmd-click or Ctrl-click a timestamp to open YouTube without the sidebar.

**Hover over the timeline** in the player or move along the thin bar at the bottom of a thumbnail in Summaries or Review. You’ll see the time and a nearby frame without changing playback. Once you reach a thin bar, you can drift a little above or below it as you move sideways. No key is needed. The speed controls move out of the way on YouTube’s timeline.

**Click the bar to play from that point.** This works even with autoplay off and leaves your setting unchanged. Clicking elsewhere on the thumbnail still opens the video at its usual starting point.

Previews use YouTube’s own images. When needed, the extension looks up the public watch page without signing in and loads the relevant thumbnail sheet on hover. If images are unavailable, you’ll still see the time when the exact duration is known. Hovering doesn’t start another player, change your saved position or use AI credits.

If you pick a timestamp while the player loads, the latest choice takes priority. If a jump or a start from the bar stalls for eight seconds, **Open at … on YouTube** appears under the title. It opens the requested time in a new tab. You can also keep waiting in the same player. The option disappears when playback recovers.

Choose **Expand video** (four corners) beside the title to load the player at full width with the same saved position. Expanding an open video keeps playback in place. **Close player** appears to the left of **Expand video** and **Theatre mode** so both view controls stay put. The video stays at the top while you scroll through its summary and the other videos in your filtered library. The grid, expanded view and theatre mode load more cards as you scroll. Switching between them keeps the cards you’ve already loaded. You can organise or delete other cards without interrupting playback.

When the page has focus, these shortcuts control the player you most recently opened, expanded, clicked or focused. This includes a second video you play below the expanded player. Closing it returns control to the previous player. Hovering leaves the choice unchanged. Theatre mode and Review take priority while open. The number keys also work inside the video in every layout. In theatre mode all the shortcuts work inside the video. Inputs, editors and menus keep their normal keys.

| Key | Action |
| --- | --- |
| **Space** | Start from YouTube’s Play button, or play and pause a loaded video |
| **E** | Expand an open video from the grid or Theatre mode. Press again to return to the grid. |
| **T** | Toggle theatre mode for an open player in the grid or expanded view |
| **⌘Enter** or **Ctrl+Enter** | Take a timestamped note in Scratchpad |
| **M** | Mute or unmute |
| **← / →** | Jump back or forward five seconds |
| **J / L** | Jump back or forward ten seconds |
| **1–9 / 0** | Jump to 10–90% or return to the start |
| **Shift+Period / Shift+Comma** | Increase or decrease speed by 0.25×, even when the video itself has focus |
| **O** | Open YouTube in a new tab without the sidebar and pause the embed. Use the current playback position when available, falling back to the selected link. |

Drag the bottom edge of the expanded player down for a taller video or up for more reading space. Double-click the handle or press Enter to restore the original height. Each expanded session starts at the default height. Below the player, each card keeps its details under the thumbnail with the viewing recommendation and summary alongside them. The two sides stack when space is tight. This leaves your usual library layout unchanged.

Press **T** or click **Theatre mode** beside the video title to fill the browser tab. Scroll down to shrink the video and keep it pinned above the summaries. Scroll back to the top to fill the tab again. Press **T** again or **Escape** to return to your previous layout.

Once pinned, the player uses about 38% of the tab height by default. Drag the handle beneath it or use **↑** and **↓** to resize it. Theatre mode remembers this height separately from expanded view. Double-click the handle or press **Enter** to restore the default.

In expanded view or theatre mode, rest the pointer on the far right edge of the video to peek at Chat, Scratchpad and Transcript (if enabled). The tools slide over the full height of the window without resizing the video or moving your place in the summaries. Moving the pointer away hides the peek unless you’re writing in Chat or Scratchpad. Click outside or press **Escape** to close it. Both editors keep your drafts.

Click **Scratchpad** in the peek to collapse or expand it. Both viewing modes remember that choice across videos and reloads. If captions are unavailable and there’s no summary for Chat, Scratchpad fills the peek without a collapse arrow or an empty Transcript heading. This leaves your usual layout and transcript setting alone. Opening Scratchpad directly from a video card also leaves the peek preference alone.

Drag the panel’s left edge to resize it, or focus the handle and press **←** or **→**. Double-click the handle or press **Enter** to reset it. Both views share the same peek width. The persistent panel in expanded view remembers its width separately.

In expanded view, click Chat or Scratchpad on a summary to keep the panel open. Edge peeks stay off until you close it. In theatre mode, opening tools from a summary below the pinned video keeps them below the picture.

Turn on **Settings → Summaries → Show transcript** to add **Transcript** below Scratchpad in Summaries, Review and the sidebar. Open it to read the full caption text stored in this browser. Click any timed phrase to jump to that moment. The transcript hides time labels and uses on-device sentence detection and pauses to group phrases into paragraphs. Older saves and videos saved without a summary may have no stored captions. Opening the viewer never fetches captions or uses API credits. Turning it off hides the viewer and leaves the saved captions available for chat.

When the matching video is open, the transcript follows playback and dims upcoming words. Word timing is estimated between saved caption starts. Scroll to read ahead or look back while highlighting continues. Click **Follow playback** to return to the current phrase, or click a timed phrase to seek and resume following.

In expanded view, you can open Chat or Scratchpad for another video while the pinned video keeps playing. The panel shows the selected video’s thumbnail and title. Click either to scroll to its summary. Unsent questions stay with their videos in the current tab.

Drag the vertical divider to set the panel width, or double-click to reset it. Narrow windows stack the tools below the video. Click **×** or the same open tool’s icon to hide the panel and keep the full-width video. Click the other icon to open that section alongside the first. With the panel closed, use **Back to summaries** or Escape to return to the grid. Switching views keeps the same player and leaves playback up to you.

Several cards can play independently. Searching, filtering, sorting and changing layouts keep playback going. An open player that no longer matches your search or filters is marked **Outside current filters**. It stays out of the results count and suggestions. Use **×** beside its title to close it. To close the other players in the grid whenever you open one, enable **Settings → Summaries → Close other players**.

When you return to the grid from expanded view or theatre mode, a playing video moves into the floating player, even if its card is visible. It keeps playing as you browse. Click **Return video here** on the card to put it back inline, or click the floating title bar to scroll back to the card. Videos that are paused or waiting for Play stay inline.

Scroll up or down in the grid and the playing video floats when less than half of it is visible. It returns to its card when at least half of the video area is back in view. Only one video floats at a time. Starting another video gives it priority. Pausing a floating video keeps it in place so you can resume. Click **×** on the floating title bar to close the player and save your place without scrolling back to the card.

Choose **Expand video** or **Theatre mode** at the right end of the floating title bar to switch views without restarting playback. Drag the title to move the player or drag the lower-left grip to resize it. You can also focus either control and use the arrow keys. Summaries remembers the size and position on this device. Click the grip to restore the original size and top-right position.

#### Queue videos

Click **Add to queue** to the left of Category. Videos go to the bottom of **Up next** by default. Change this under **Settings → Summaries → Add to queue**.

For a one-off choice, hover over **Add to queue** for 400 ms or focus it and press **↓**. Choose **Add to top** or **Add to bottom**. Your default stays the same.

The button shows the video’s position in **Up next**, then a play symbol while it’s the active queue item. Click the number or play symbol to remove the video from the queue. Adding a video that’s already playing keeps it for later if you interrupt it. Adding or removing the current video leaves playback running.

Open **Queue** at the bottom right. Its badge counts only **Up next**. When **Up next** is empty and you have unfinished videos, the icon opens **In progress** directly. You can add or remove videos from cards while the queue stays open. In theatre mode, scroll down until the video pins to reveal the queue below the picture.

Open the funnel beside the Queue tabs and tick any number of **Categories** and **Lists**. For example, selecting Design, Science and the Shortlist list shows videos in Shortlist that belong to either category. Choose **Uncategorised** for videos without a category. Tap a pill to remove that choice, or open the funnel and choose **Clear all**.

Filters apply to **Up next** and **In progress** in this tab, independently of the library filters. The badge shows matches out of the full queue.

Playback continues through matching videos in queue order and stops after the last match. **Now playing** stays visible. Reordering moves matching videos between their existing positions. **Clear matches** removes only the matching videos from **Up next**.

**In progress** shows saved videos from 5% watched until they reach 95%, most recently played first. It ignores grid filters and excludes Archive. Turn on **Include hidden lists** to see unfinished videos on those lists too. This starts off and is remembered across Summaries tabs in this browser.

Click a title to pick up where you left off, or use **Add to queue** beside it to play it later. Selecting a video already open for playback brings its player into focus. Only **Up next** plays automatically after a video ends. **Clear queue** leaves **In progress** intact.

Each video in **Up next** starts at the last speed you used, including after **Archive**, **Restore** or **Delete**. With autoplay off, the video still waits for **Play**. If you switch from 2× to 1.5× while watching, the next video starts at 1.5×. Temporary hover previews don’t count. Closing the player or reloading Summaries clears the speed.

The remaining time includes **Now playing** and **Up next**. It accounts for saved resume points and uses the current playback speed, including while the next video waits for **Play**. A fresh queue uses 1× for the estimate. Countdowns are excluded. **At least** means some runtimes are missing and only the known footage is counted. **Duration unknown** means there’s too little information to estimate a time.

Each row shows the title, channel, category and any lists, with the time beside the progress bar. Hover over **Now playing**, **Up next** or **In progress** to see the video thumbnail. Move along the progress bar to preview different moments and click the bar to play from the time shown. Move back to the title to restore the thumbnail.

Long titles scroll to reveal the rest. Drag an **Up next** handle or focus it and press **↑** or **↓** to reorder. Hover or focus a row to reveal **Move to top** above the handle and **Move to bottom** below it. Clicking either button keeps your scroll position. With the handle focused, **Home** and **End** move the video and scroll it into view.

Click the **Now playing** title to focus the current video in expanded view. In theatre mode, the video fills the tab again. Playback, pause state and queue order stay unchanged.

Choose **Play queue** or click a title. With autoplay off, choose **Open first video** and press YouTube’s **Play** button.

The **Autoplay** switch beside the history clock controls the same setting for all Summaries videos. Switching autoplay off during a countdown leaves the finished video’s actions on screen. Switching it back on restarts the countdown at your chosen delay.

**Up next** shows up to five videos at a time, or fewer in a short window. Scroll the list to reach the rest. **Now playing** sits above the list. If you skip ahead or choose another title in the queue, the interrupted video goes first in line to resume. **Clear queue** asks for confirmation and leaves the current video playing.

When a video ends with another queued, the finished video’s actions and the next video’s thumbnail and title stay on screen. With autoplay off, there’s no time limit. Choose **Open next** to load the next video, then press YouTube’s **Play** button. **Archive**, **Restore** and **Delete** apply to the finished video and open the next one in the same viewing mode once the action succeeds. **Cancel** dismisses the panel and keeps the queue.

You can also save the finished video to **Reader** or **Raindrop**, or send it to **Downie**. These buttons share their saved state with the video card and leave the panel open so you can use more than one.

With autoplay on, the next video starts after five seconds. The countdown pauses while you hover over the finished video actions, focus them with the keyboard, wait for a save, confirm deletion or peek at Chat or Scratchpad. It resumes with the time left. Choose **Play next** to skip the wait. Set **Settings → Summaries → Queue countdown** to 0–60 whole seconds. Zero skips the panel only when autoplay is on.

The expanded or theatre player takes priority. In the grid, the queue follows the player that was last playing when you started queueing. Queued videos open expanded or stay in theatre mode. If the browser blocks autoplay, press **Play** in the video.

When a queued video starts, it leaves **Up next**. If you delete it during playback, the next queued video opens immediately in the same viewing mode. With autoplay off, it waits for you to press **Play**. If you close the player instead or pause it and play another video, the interrupted video returns to the front of the queue. Pausing alone keeps your place in the player.

The queue is saved in this browser profile and shared across Summaries tabs. If you close Summaries or reload the extension during a queued video, it returns to the front of **Up next** when you reopen Summaries. Playback waits for you to start it. Opening a second tab leaves videos playing in the first tab alone. Playback in Review stays separate. Deleting a save also removes it from the queue.

#### Player and card controls

Summaries and Review try to pop out the playing video when you switch tabs or another window or app takes focus. Window switching ignores brief focus changes and works even if the video is still visible. If several videos are playing, the last one you started takes priority. Automatic PiP stays open across repeated switches. When you return, click or press a key in the tab to bring the video back inline. A paused video returns immediately. PiP windows you opened manually stay under your control.

Helium can require a recent click or keystroke in the tab to open a new PiP window. If the video stays inline, use the PiP button on the video. Under **Settings → Summaries**, you can change **Picture-in-picture on tab switch** and **Picture-in-picture on window switch** independently. Both are on by default. If you previously turned off automatic PiP, both start off.

Beside the channel and publication date, a dot on Scratchpad or Chat means you have saved notes or a conversation. The button lights up while that tool is open.

Summaries thumbnails show **Save to Reader**, **Save to Raindrop** and **Open in Downie** at the top left. A green tint shows where you’ve saved or sent the video. Opening the player moves those buttons to the right of the category and list controls, before any pinned actions, **Archive** and **Delete**. Narrow cards can show actions on a second line. On the smallest cards, use **More** or the footer to delete. Archived videos show a filled **Restore** icon with an upward arrow. Review keeps its own controls.

Category, Lists and the suggested collection sit below the channel. Scroll sideways or use the arrows to see longer labels. A fade and arrow show where more labels are available.

Hover over **More** in the footer to preview the menu or click to keep it open. Pin up to two actions across all cards. Choose from **Regenerate**, **Mark as watched** (or **Mark as unwatched**), **Keep idea** and **Read instead**. Click the same pin again to remove a shortcut. Press Escape or click outside to dismiss the menu.

At the bottom of each card, **Regenerate** runs the summary again. In the sidebar, use the circular arrow. Failed summaries show **Retry** beside the error on the card, in the sidebar and in Review. Both actions fetch fresh captions and request a new summary even when the video already has a transcript. Your notes, chat history, list memberships and manual category stay in place. **Delete** asks for confirmation wherever you use it. **Cmd-click** Delete or the sidebar bin to immediately delete the summary, scratchpad, captions and conversation. Review still confirms batch deletions.

### Watch history and time spent watching

In **View settings** (the sliders icon), choose **Insights → Watching** for a summary or **History** for individual sessions. Pin either with the eye button. The clock in Queue opens the latest 20 sessions. **View all history** opens the complete list.

**Watching** starts with the last seven calendar days, including today. Compare 7, 30, 90 or 365 days, or choose **All time**. The eight-hour workday comparison uses actual playback time. Once the selected range covers at least a week and fits within the recorded history, the yearly equivalent shows what that daily average would add up to over 365 days. These estimates include background playback and cannot tell whether you were paying attention.

Click a bar or calendar square to see what played that day. Select a channel, category, playback source, video or speed to inspect its sessions. **Replays** counts additional sessions for a video in the selected period. **Playback speed and time of day** shows the busiest hour, content duration and how much faster or slower playback was than 1×. **Library** keeps the existing estimates for reading summaries and the channel ratings.

History starts with new playback of saved videos in Summaries, Review, Queue and YouTube watch tabs in this browser. There is no backfill from YouTube. Playing again after the end, reopening the player or returning after more than 30 minutes creates another entry. Seeking, changing speed or briefly pausing keeps the current session together. Opening a poster alone records nothing. Play time is estimated from playhead movement and speed, with checkpoints around every ten seconds and on pause. Ads, buffering and skipped sections are excluded. Overlapping players count once in total time and separately in breakdowns.

Search history by title or channel, or filter by dates, source and category. Expand a session to see the sections played, speeds and elapsed times. You can open or queue a video that is still saved, including one in Archive.

History stays in this browser until you remove it. Deleting a video keeps its history, including the title, channel, category and viewing times. Use **Remove from history** on an individual session or **History settings** to clear all history, keep only the last 30, 90 or 365 days, or pause recording. History controls leave saved videos, resume positions and watched status intact.

### Finding and reviewing videos

**View settings** (the sliders icon) opens with **Layout**, followed by the toolbar tools. Select a name to use it once. The eye shows or hides its toolbar shortcut. Drag the handle on the left to move a tool. The other rows slide aside to show where it will land. Press Escape to cancel or use ↑ and ↓ on a focused handle to reorder with the keyboard. Hidden tools keep their position. You can also hide **Add video** here.

**Lists** and **Collections** appear beside the filters by default. Scroll the pills or use the arrows to browse. **New list** and **Edit lists** stay on the right. Choose a pill to filter the grid. Click × on the selected pill to return to the choices.

In **Edit lists**, click a list to edit it or drag its pill to reorder it. Use ← and → on a focused pill to move it with the keyboard. Escape cancels a drag. The order also applies to the list picker on each video. A crossed-out eye before a name means that list’s videos are hidden from **All videos**.

**Ask** and **What to watch** open below the filters. **Insights** and **Takeaways** open in dialogs. Press Escape to return to your place. Panels and toolbar changes animate unless you prefer reduced motion.

**Status** and **Category** keep their names when you filter. Your selections appear as pills below the toolbar. Use × to remove just one filter, or choose **All videos** or **All categories** in the corresponding menu. To jump to a category, type its first letters and press Enter.

Summaries opens in **To watch**, which includes **Unwatched** and **In progress**. A video moves to **Watched** when playback reaches 95% of its runtime. Its card and chat stay available so you can still file or delete it. The queue waits for the video to finish before advancing. Remove the **To watch** pill to include completed videos, or choose **Status → Watched** to see just those videos.

**Archive** on a card or in the sidebar puts the video away. The outlined box with a down arrow changes to a filled box with an up arrow for **Restore**. Finishing a video alone never archives it. Archived videos leave the regular library, list results and watch suggestions. Their summaries, captions, notes, chats, playback progress and list memberships stay intact. An expanded video and its chat stay open until you close them. Choose **Status → Archive** to see them, including completed videos, then **Restore** to return a video to its previous lists and playback filters.

The first time the updated extension opens your library, it moves every video in the old Archive list into Archive. The upgrade removes that list and its automatic filing rules. Other lists and their rules stay in place.

Click the **Summaries** title to clear the search and filters and return to **To watch**, even from **Search all**. Your sort and layout preferences stay saved. **Clear filters** and **Add video** stay within **Search all** when it’s active.

Search starts within your current filters. **Search all** includes watched videos, archived videos and hidden lists until you choose **Back to filters**. Switching between these views keeps your search text. Ask and What to watch keep their own rules for hidden lists.

Use the funnel in the search box to choose **Search in**. By default, search covers titles, channels, categories, collections, summaries and saved Scratchpad notes. Words can match across fields. Select just **Scratchpad** to search your notes alone. Turn on **Transcripts** to include saved captions, or choose **Search transcripts too** when a search finds nothing. A dot on the funnel indicates a custom selection. This browser remembers your choices until you change them or choose **Restore defaults**.

Click a highlighted Scratchpad excerpt to open your notes. If the match has a timestamp earlier on the same line, the excerpt shows that time and jumps to it instead. Timed transcript excerpts jump to the matching caption. Search runs locally, skips Chat and temporary notes, and never fetches missing captions or uses API credits.

For unfinished videos, **Watch here** in Summaries and Review loads the player at the last position recorded in this browser. Press Play to continue. The thin bar under each thumbnail and player shows your progress. It stays full for watched videos, even during replays. Playback in a YouTube watch tab can update your position too. A timestamp or a position sent from the sidebar takes priority. Reaching 95% or manually changing watched status clears the saved position.

**Status** lets you combine one choice each from **Review**, **Playback**, **Relevance**, **Summary** and **Scratchpad**. Choose **Kept** and **Unwatched** to find videos you kept and haven’t reached 5% on yet. The counts reflect your other filters. Select a choice again to remove it. **All videos** clears the Status choices together.

Choose **Status → Scratchpad → Has notes** to find videos with saved notes. Blank and temporary notes don’t count. To include watched videos, choose **All videos** first, then **Has notes**.

The **Sort videos** icon beside search stays visible inside lists and collections. A dot appears when you change the default order. Sort by saved or published date in either direction, shortest or longest runtime, or earliest best-before date. The order applies to all results and within each Review group. Missing values come last. Watchlater remembers your choice in this browser, even when you clear filters.

**Status → In progress** has its own sort setting and defaults to **Recently played**. Starting or resuming playback in Summaries, Review or a YouTube watch tab updates the play time in this browser. Cards keep their place while you browse. Return to **In progress** to see the latest order. Videos without a recorded play time follow in newest-saved order. Other views default to **Saved · newest first**.

**In progress first** shows unfinished videos by most recent play, then unwatched videos by newest save. Watched videos come last, most recently completed first. Reaching 95% for the first time, finishing playback or choosing **Mark as watched** records the completion time. **Mark as unwatched** clears it. Videos without a recorded play or completion time come last in their group, newest saves first.

**Random** keeps the same shuffle as you browse, filter and review. Reload Summaries or switch away from Random and back to reshuffle.

On a card, open the category or list menu and type the first letters of a name to jump to it. Enter selects a category. Space toggles a list and saves the change immediately. **New list** creates a list and adds this video. Click outside or press Escape to close the popover.

Choose **Category → New category** in the toolbar, or choose **New category** on a card to assign it to that video too. Type a name to get a suggested classification prompt. You can edit it, add examples of what to include or exclude, or choose **Use suggestion** to start over. Custom categories work in filters and automatic list rules.

Open **Category → Manage categories** to edit a custom prompt or switch any category off. This hides it in menus, pauses its list rules and stops Luna from assigning it. Videos keep their labels and list memberships. Switch it back on to restore the choices and rules. If all categories are off, Luna still produces summaries and insights.

Only custom categories have **Delete**. Confirming deletion removes the prompt and matching list rules. Affected videos become **Uncategorised** and stay in their lists. Watch history keeps its original labels.

Summaries stores custom categories in this browser. The suggestion is generated locally from the name. Luna receives enabled category names and prompts in the existing analysis request, including when you regenerate a summary or add insights. Saving a prompt makes no API request and leaves existing assignments alone. Manual choices survive regeneration.

Click a collection name to see related videos. Open **More** to keep an idea, mark a summary as read instead of watched, rate it or change its relevance window. Older summaries can also get insights here.

- Hover a channel for its handle, click to filter or Cmd-click to open YouTube. Hover or activate **+N** for more collaborators. Search includes every captured name and handle. The byline shows publication and the footer shows when you saved it. Hover for local time when available. A date without a time keeps its calendar day. Missing bylines or dates on older cards are looked up one at a time from public YouTube pages as you browse, without cookies or a paid generation.
- **Lists** are manual groups with optional rules. Shortlist starts visible. A video can belong to several lists. Hidden memberships exclude it from the default library and time filters. Open the list to see those videos. Failed and pending jobs stay accessible. Deleting a list keeps its videos.
- Choose **Edit lists** and click a list to select any combination of categories and channels. One match suffices, including a credited collaborator with a matching channel ID. Category changes can add memberships. Removing a rule or changing the category preserves previous memberships. Select **Include existing matches too** to apply the rules to current saves.
- **Collections** group related subjects. Timestamp links jump to matching caption passages. Watch recommendations use text and may miss visual details.
- **What’s new?** compares a video with related summaries from the same publishing channel. Only earlier publications qualify, regardless of when you saved them. If the channel or publication order is unclear, Luna skips the comparison. Among equally relevant matches, recent uploads come first.
- Expand **What’s new?** to see up to two comparisons, each linked to the earlier video. **New** highlights a substantial addition, **Changed** explains a revised claim or recommendation, and **Repeated** flags familiar advice with little added value. Comparisons are made during analysis. Older unlabelled comparisons stay hidden and saving a video doesn't trigger a paid review of earlier summaries.
- **Unwatched** includes videos below 5% and videos without a measurable playback position. Summaries still saves early resume points. **In progress** starts at 5% in Summaries, Review or a YouTube watch tab in this browser. Saving with the sparkle while watching counts too. At 95%, the video becomes **Watched**. Both thresholds use the playback position, including seeks after playback starts. Playback continues through the end. Replaying a watched video keeps it watched. Use **••• → Mark as watched** or **Mark as unwatched** to correct a video’s status. These are local flags. The extension doesn’t import YouTube history.
- **Watch soon** shows suggestions to watch in full or in part during the last third of their relevance window, capped at seven days. **May be dated** collects videos past that window. Select **Best before · soonest** to review the most overdue videos first. The flag estimates when a video might become less relevant. The clock starts at publication or, when unavailable, the saved date. Choose a different window or **Evergreen** under **••• → Relevance**. No video expires automatically.
- **Watch soon** and **May be dated** respect the current list, category, channel, collection and search, including results you haven’t scrolled to yet.
- On older cards, **Add insights** rereads captions and uses one paid analysis request while preserving the summary.
- Mark **Useful** or **Already knew this** for channel insights. **Read instead** counts estimated time saved at normal playback speed less reading time at 220 words per minute. Missing durations contribute zero. After deletion only anonymous read counts and aggregate saved seconds from this feature remain.

### Recognising a sales pitch

Watchlater checks for promotions after writing the summary. **Likely sales pitch** flags a sustained push toward an offer. **Likely sponsor-led** means a disclosed sponsor appears to shape the whole video. Look above the watch recommendation for the reason. Click the timestamps, when available, to check the relevant passages.

The creator’s description provides context. A sponsor break, an affiliate link or an invitation to subscribe alone should leave the recommendation unchanged. A warning requires two supporting caption passages at least 20 percentage points apart in the transcript. The model judges their meaning from text and can miss or misread a promotion. A missing warning gives no assurance of independence.

New summaries and **Regenerate** use this assessment. Existing saves stay unchanged until you request an update. **Add insights** on older cards runs the assessment while keeping the original summary. **What to watch** favours independent options and labels flagged videos it still recommends.

### Find something to watch

Open **View settings → What to watch** and describe a mood, topic or idea. Try “A quiet escape to the coast, ideally two short videos.” Minutes start from the viewing timer. The default estimate is **2×** with up to **10 extra minutes**. Choose five minutes or no extra time for a tighter limit. Watchlater remembers the speed and allowance. Changing the estimate leaves playback settings alone.

The count updates immediately when you change the minutes, speed, extra time or library filters. It counts each video that fits on its own, including the extra time. The mood helps choose suggestions after you submit.

Each suggestion is one video or a group of up to four. The time applies to the whole group. With 20 minutes at 2×, Watchlater aims for up to 40 minutes of original footage and flags any overrun in viewing time. Use **Watch here**, **Next video** and **Back to suggestions** to move through a group at your own pace.

Only **Suggest videos** makes a paid request to GPT-6.2 Sol at High. Watchlater considers all videos within your current filters, skipping archived videos, videos marked **Read instead** and those missing a summary or exact runtime. It sends your request, time budget and up to 24 candidates with their titles, creators, topics, collections, estimated viewing times, dated flags, any promotion labels and up to 480 characters of each summary. Transcripts and scratchpad notes stay out of this request. The mood and suggestions stay on the page. Summaries still use GPT-6 Luna.

### Review a batch

**Review** covers summaries and failed attempts across all lists, including hidden lists. It ignores the grid’s filters and search. Archived videos, saves without a generation attempt and jobs still running stay out of the batch.

Start with unwatched and in-progress videos. Review pauses before watched videos, then shows failed summaries together with the reason for each failure. A watched video with a failed summary appears only in failures. You can enter a group, skip ahead or finish. Each group keeps your sort order. Choose **Retry** beside a failure in the list or on the individual video to try that summary again. Progress appears in place and you can still read any previous summary. Retrying can use API credits.

Choose a period under **Saved** to narrow the batch. Counts use your local save dates when you open Review. Weeks start on Monday. The last 7 and 30 days include today. The video details and summary scroll separately on wide screens. The controls stay in place as you move through the batch.

The thumbnail and player fill the left pane edge to edge. Drag the divider or focus it and press ← or → to resize. Double-click or press Enter to reset. Review remembers its own split independently of the library. Narrow screens stack the panes.

Use **Add to queue** at the start of the category row to queue the video without advancing Review or changing your decision. Hover for 400 ms or focus the button and press **↓** to choose the top or bottom. Click the queue position to remove the video.

Use **Lists** below the thumbnail to add or remove a video from lists, or create a new list. Changes save immediately, including during **Review again**. **Archive** and **Restore** also save immediately. Filing a video leaves your review decision and place in the queue unchanged, even if a hidden list removes it from the grid.

Below the scrollable summary, expand **Chat with video** or **Scratchpad** to ask questions and take notes before deciding. A dot on a collapsed tool indicates saved content. Escape in either editor collapses it and keeps you on the current video.

The **Review** button counts undecided videos across that whole batch, including skipped videos. **Status → Needs review** filters only the grid. Before showing previously kept videos, Review pauses with a count. Choose **Review again** for the whole group or **Review failures** for just the failed summaries in the selected date range. Reviewing failures does not retry them automatically. **Keep** persists across sessions for this version of the summary, independently of playback. Regenerating a summary makes it new again. Adding insights alone keeps your review decision.

At the end, **View kept** clears the grid’s search and filters to show your choices from this review, including those in hidden lists. Closing Review normally leaves your filters in place. If you also delete videos, the confirmation message offers **View kept**. Remove **This review** to see all kept videos matching your search and library filters. Remove **Kept** instead to include videos you skipped in this review. Use **••• → Return to review** to put a kept video back in the queue.

| Key | Action |
| --- | --- |
| ← / → | Seek five seconds when a player is loaded. Otherwise move between videos without changing your choices. Left also resumes from the checklist. |
| ↑ / ↓ or Page Up / Page Down | Scroll through a long summary. |
| **S** | Leave the video unreviewed, including on a second pass. Choose **Review skipped** at the end to revisit undecided videos. |
| **K** | Keep the video, clear any deletion mark and remember it as reviewed. |
| **Q** | Add the video to the queue at your default position or remove it. Stay on the same video. |
| **A** | Archive the current video. It stays in this batch and drops out of future reviews. |
| **R** | Restore the current video from Archive. |
| **I** | Keep an idea in Takeaways. |
| Delete / Backspace | Mark for deletion and advance. |
| Esc | Close Review and cancel pending deletions. |

Choose **Review marked** to finish early. The checklist includes every mark from this session, even if you changed the save period. Uncheck any videos you want to keep. Only the final **Delete** button removes checked summaries. Ideas, Reader and Raindrop saves, and requests sent to Downie take effect independently.

Review uses the same **Watch here** player. The player takes keyboard input while it has focus. Click the summary to use review shortcuts again. Moving on or closing Review stops the Review player.

### Asking questions and keeping ideas

- **Ask** searches all results within your filters. Choose **All videos, including Archive and hidden lists** to search the whole library. Watchlater suggests sources by subject and channel, including exact @handles. General questions use the most recent saves. If a specific topic has no keyword matches, asking stays disabled until you choose a source or rephrase.
- Expand **Choose sources** to search by title or channel and check up to eight videos. Changing a checkbox keeps your selection fixed as you type. **Use suggestions** restores automatic selection. Videos that leave the current scope or are regenerated drop out of manual selections.
- **Ask Luna** sends the question and selected summaries with titles, authors and publication dates in one paid request. Questions and answers stay on the page. Use **Show supporting point** to check a citation or **Keep idea** to save an edited finding. Timestamps come from saved caption matches when available. A dated warning describes the source’s relevance window.
- **Keep idea** lets you edit a suggested action, start with a summary point or write your own. Suggestions use the existing analysis request. Keeping an idea uses no API credits. **Takeaways** stores your chosen text with its source title, channel, video link and optional timestamp locally until you delete that takeaway, even if you delete the summary. Search and check off ideas here.

For setup, use Node 24 and the unpacked extension at this checkout. Keep `OPENAI_API_KEY` in the ignored, owner-only `.env.local` file. Never distribute the checkout with that file. Run `npm run setup:luna` once, reload the extension at `chrome://extensions`, accept the additional permissions if prompted, and refresh existing YouTube tabs. The installer registers a per-user native messaging host under `~/Library/Application Support/net.imput.helium/NativeMessagingHosts/`. Its two files are `local.mvs.youtube_summary` and `local.mvs.youtube_summary.json`. The registration depends on the Node executable and checkout paths. Review the registration if either moves.

The worker opens one muted background tab at a time and uses a temporary declarative request rule to block Google video delivery in that tab. If startup cancels the initial navigation and leaves the extension’s own blank tab untouched, it retries navigation once before reading captions. It reads YouTube's transcript even if hidden by cosmetic filters. Removing the controls or blocking caption requests may prevent extraction. Activating or navigating the temporary tab can interrupt retrieval. Missing captions and interrupted jobs show up under **Needs attention**. Retry manually to avoid repeating a possibly billed request.

The native helper normally makes two requests to GPT-6 Luna with response storage disabled. Each request uses OpenAI API credits.

1. **Summary** sends the writing instructions separately from the title, channel, domain and transcript. The default prompt asks Luna to preserve uncertainty without adding its own judgements about the evidence.
2. **Analysis** checks for promotions, assigns an editable category and suggests chat questions. It uses the summary, video title and channel, selected caption passages, available creator description, publication date and up to 30 collection names. For comparisons it includes titles and up to 1,600 characters of each summary from up to four related, earlier videos on the same channel. Analysis failure preserves a successful summary. A manual category choice survives regeneration.

Before analysis, the helper checks the first line and each bullet for openings the default prompt rules out, such as “The presenter” or “Creator says”. If it finds any, it sends only the flagged lines to Luna in **one extra paid request**. If a replacement still starts with a prohibited phrase, the helper keeps the original line and applies the other valid edits. If the request fails or the response has the wrong structure, it keeps the original draft. Custom prompts and **Add insights** skip this check.

The extension reads up to 5,000 description characters from the same watch page, replaces HTTP and www links and email addresses with placeholders and never follows those links. The raw description stays out of saved records, previews and chat requests. List rules, membership and ratings stay local. The extension stores captions and completed conversations in separate local records. The API key stays in the native helper’s environment file. Settings and the native helper use the same defaults in `scripts/youtube-summary.txt` and `scripts/youtube-chat.txt`.

## X/Twitter downloads

X Broadcasts offer both the direct MP4 download button and **Open in Downie** in the same hover controls. The direct button uses the existing MP4 detection and audio verification; if the player does not expose a complete MP4, it reports an error. The Downie button sends the Broadcast page URL so Downie can resolve its stream and title. Downie manages its download and filename.

If the controls do not appear, check the extension's **Site access** in `chrome://extensions`. With **On click** access, activate the extension from its toolbar button on the X tab and reload the page if prompted. Hover controls require access to that page.

After updating the extension, reload it in `chrome://extensions` (also in Arc), then reload any open X tabs. Open/play an accessible video, signed in or logged out, and hover over it to use **Download highest-quality X video with audio**. The file is saved through the browser's normal downloads flow; check the browser's Downloads list for progress, completion, or an interrupted transfer.

Filenames use `@handle tweet-id Display Name Tweet text….mp4`. Tweet text is capped at 80 characters, with whole emoji preserved; invalid filename characters and line breaks become spaces. Very long names/text are shortened further to fit filesystem limits. The ID is always included, even for posts without text. Missing names/text are omitted; if post metadata cannot be identified, the filename falls back to `x-video media-<media-id>.mp4`. Metadata is matched to the selected video, including quoted/reposted videos, and duplicate downloads receive the browser's normal numbered suffix.

The extension reads only that player's available renditions and matching post metadata when clicked. It does not send posts to a downloader service, copy login credentials, or keep private video URLs or post text in extension storage. The browser uses the current profile's session for media requests. This adds the `downloads` permission and access to `https://video.twimg.com/*`; [Chrome's downloads API](https://developer.chrome.com/docs/extensions/reference/api/downloads) handles saving the original file without re-encoding.

"Highest quality" means the largest complete MP4 rendition X supplies to the current player, not the original uploaded file or a potentially higher streaming-only rendition. Logged-out players may expose one complete MP4 through a download URL, or a rendition list in the selected media's resolved Relay inline fragment even when the download URL is absent. The extension matches that fragment to the player's media ID and uses the largest complete MP4. Matching Relay post metadata supplies the same filename format as signed-in downloads; unavailable post text is omitted. The downloaded MP4 must contain both audio and video tracks. Silent GIFs, live streams, DRM media, HLS-only videos, unavailable/expired media, or files whose tracks cannot be verified produce an error instead of a misleading download. Access depends on the post and its media being available in your current browser session. X's internal player metadata can change; if detection stops working, reload the tab first.

## Backup and restore

To move Summaries to [Watchlater](https://watchlater-library.charlie-36f.workers.dev/), follow steps 1 and 2, then choose **Account → Upload backup** on the web. **Choose videos to add** keeps the existing library. **Restore to account** replaces it. The **Export content** dialog links to the backup settings, and its own downloads are for reading in other tools.

1. Finish your edits and wait for any summaries or chats to finish. Open **Extension options → Backup → Export backup**. Leave **Include connection tokens** on for a complete copy.
2. Enter and confirm a password of at least 12 characters. Choose **Download backup** and keep the `.mvsbackup` file and its password in separate safe places. The extension cannot recover the password.
3. On a fresh install, open **Extension options → Backup → Restore backup**, select the file, enter the password and choose **Check backup**. Check the date, counts and token setting. You can cancel here to check a file without restoring anything.
4. Close other extension tabs and side panels. Choose **Restore and replace** and keep Settings open until verification finishes. **Done** reloads Settings. Refresh any open video pages.

Restoring replaces the profile’s extension data. Export your current profile first if you want to keep it. Changes to synced preferences can reach other devices. Only restore files you trust. The preview warns about pending Reader changes and queued summaries that may resume. Queued summaries can use OpenAI credits. If a summary was already running when you exported, it appears as interrupted so you can decide whether to retry it.

The file covers the Summaries library, transcripts, Scratchpads, conversations, takeaways, categories, lists, ratings, review decisions, playback positions, watch history, queue, preferences and prompts. It also includes legacy YT Lists, local Recent saves, cached Reader data, deletion markers and pending sync records. The separate JSON exports for YT Lists and the website remain available for those tools.

Turning off **Include connection tokens** excludes Reader and Raindrop tokens and the website pairing. Restoring that copy removes any existing connections. Even with tokens included, browser permissions, sign-ins, data held only by remote services and the native helper’s OpenAI key need separate setup. For a restored website pairing, sign in and choose **Connect / verify** in **Sync and export** with a blank device token. Active tabs, live requests and unsaved text stay with their original session.

## Export selected content

Open **View settings → Export content** in Summaries, **Extension options → Backup** or **Account → Export content** on the web. A video's menu also has an export action. Choose the current results, a list or one video. Narrow the selection by search, channel, category or date and check the sections to include. To export part of your queue, choose **Queue → Filter and choose videos** and use the funnel to select categories and lists.

Markdown can be one document or a ZIP with a linked index and one file per video. Plain text, CSV, JSON and JSON Lines work with other tools. Select one video with timed captions for WebVTT or SRT. **Export only a caption excerpt** works in any format and preserves the original timestamps. Exports are readable by anyone with the file. Use **Export backup** for a password-protected, restorable copy.

## Settings

- In Summaries, choose **View settings → Summaries settings** to open Settings in a separate tab. The **Summaries** link in the header returns to your open library. Chrome also offers **Extension options** under `chrome://extensions`.
- **Summaries** groups playback, queue, timer, picture-in-picture, transcript and appearance preferences. Under **Summaries shortcut on YouTube**, show or hide the floating sparkle and choose a corner. Existing visibility and position choices carry over. The shortcut hides on watch and live pages and in fullscreen.
- Overlay step can be set to any value from `0.01` to `16`
- **Hover preview → Change speed on hover** pauses or resumes previews in open tabs without erasing your bands. Move across the diagram to try your layout, or focus it and use the arrow keys, Home and End. This does not play media or change settings.
- Hover preview defaults to center `20%` at `1x`, then `10%` per side at `1.5x`, then another `10%` per side at `2x`
- Each hover band width can be set from `0%` to `100%`
- Each hover band speed can be set from `0` to `16`. A width of zero removes the band. A speed of zero keeps its space at your saved speed. If a player rejects a speed, the previous speed stays in effect.
- The options page supports direct number input plus `-0.25` and `+0.25` adjustments
- Reader saving requires a Readwise access token in **Extension options**
- Raindrop saving requires a Test token from your Raindrop.io app in **Extension options**; the token is stored locally in this browser
- Under **Connections → Raindrop.io**, optionally enter comma-separated **Tags** and choose a **Collection**. These settings save automatically and apply independently to future extension saves, including embeds and local Recent saves. Leave tags blank and choose **Unsorted (default)** to reset. The collection list includes nested collections; **Refresh collections** reloads it using the saved token. A failed refresh keeps your saved destination. The separately connected Watchlater website uses its own service settings.
- In **Video overlay → Icon order**, hover over an icon or focus it to see what it does. Drag it or press ← or → to change its position. Escape dismisses the tip or cancels a drag. Dimmed actions are switched off. You can still move them, and they appear in their new positions when switched back on. Site-specific actions stay in the preview.
- **Focus mode** hides YouTube Home and Subscriptions feeds. Choose **Open Summaries** to visit the library, or change the limits in **Settings → Focus mode**.
- **Daily unblocks** defaults to `3` and can be set from `0` to `100`; `0` disables unblocking while focus mode is on. Changes apply to open YouTube tabs, preserving today's usage
- Each unblock keeps the 30-second delay. **Day ends at** controls when the allowance resets (default: `02:00`, local time)
- The chosen setting applies globally, including embedded videos

## Embeds

- The content script runs in all frames, including related `about:`, `blob:`, and embedded iframe contexts, so embedded players get their own overlay too
- Picture-in-picture availability still depends on the browser API and the site or embed permissions policy, so some videos may not expose the PiP button
- The Reader icon saves the top-level page URL, while the Downie icon prefers the direct video URL when one is available

## Load In Chrome

1. Open `chrome://extensions`
2. Enable **Developer mode**
3. Click **Load unpacked**
4. Select the extension folder you cloned or downloaded locally

To build an installable folder without development files, run `npm run build:extension` with Node 24 and unzip the resulting package. Set `MVS_PACKAGE_DIR` to choose the destination. Keep the same unpacked path when updating an existing installation. A different directory can create a fresh extension profile. For the optional local Helium helper, use the source checkout and instructions above.

## Reader panel on YouTube

New successful saves wait approximately **15 seconds** before their first summary check. An open summary hover, panel, or Recent saves card shows that Reader is preparing the summary and updates automatically when it arrives. Empty summaries retry with backoff at roughly **30, 60, 120, and 240 seconds after saving**, then stop; no schedule survives beyond five minutes. Reader may take longer or automatic summaries may be disabled, so Refresh remains available afterward. An existing save returned by Reader and already cached summaries have no new delay. A shared worker schedule prevents repeated hovering or multiple surfaces from multiplying requests; persisted deadlines and one-shot alarms tolerate worker suspension and reopens. Alarms can run late when the browser sleeps. The extension needs the `alarms` permission for this recovery. [Investigation and mock validation](docs/reader-summary-timing.md).

In **Settings → Connections → Readwise Reader**, enable **Reader panel on YouTube Live**. It defaults to off. Regular `/watch` pages keep the overlay bookmark without a separate Reader launcher. On a YouTube `/live/` page, click the book icon in the page’s top-right corner to open a popover with **Summary**, **Note**, the current Reader location, tags, **Refresh**, a **More** menu, and **Close** in one compact header row. Click the tag chip to show all tags; long names truncate and narrow windows show a tag count. It shows the existing Reader summary and Document Note. The playback overlay and its one-click save work independently. The panel uses the existing YouTube access; the new-save schedule additionally uses the alarms permission.

- The script-free Note iframe is attached only when Note is first opened. Closed-panel/Summary-only use does not initialize that browsing context. The same frame remains attached afterward to preserve native editing/selection; `sandbox="allow-same-origin"` still blocks scripts. This is a conservative initialization mitigation for the reported sandbox warning; its exact attempted-script source and native impact are not yet reproduced. [Investigation and verification limits](docs/reader-editor-sandbox-investigation.md).
- The **Refresh** icon fetches the current Reader document (new saves respect the initial summary delay). Missing summaries mean no summary has been returned yet; Reader may still be processing the video or automatic summaries may be disabled. This extension does not generate summaries or invoke Ghostreader.
- Close with **Escape**, the close button, or an outside click. Keyboard users can use arrow keys/Home/End to switch views; Escape/Close returns focus to the launcher. The popover fits the viewport and does not move the page content.
- An open popover follows YouTube video navigation and refreshes the current video's Reader data without reloading the page or extension. A closed popover stays closed and does not fetch until opened. Opening binds to the current URL even before YouTube's navigation event arrives. Timestamp/hash changes for the same video keep its state without another request. Drafts remain separate for each video; late replies from previous visits cannot replace the current editor.
- Drag unused header background to reposition the open popover. Controls and text keep their normal behavior. The position stays in this tab across dismissal/video changes, clamps to the viewport after resize, and resets to the corner on a full page reload.
- Choose **System**, **Light**, or **Dark** in **Settings → Summaries → Default appearance**. System is the default and follows live system appearance changes. Launcher hover remains opaque in every mode.
- Note typing is isolated from YouTube shortcuts while native editing/selection and browser commands remain available. Escape closes the popover after the key is released; Escape during IME composition stays in the editor.
- Successful note saves show **Saved** beside the save button for three seconds, then clear. The reserved feedback slot and overlaid error/conflict details keep the editor in place; errors remain until addressed. New edits or a new save attempt clear old success feedback.
- **Save note** explicitly replaces the Document Note. Saving an empty note clears it. Tags are display-only. Reader content is shown as plain text, including any Markdown/HTML markup.
- The location dropdown follows **Note** and precedes tags. Choose **Later**, **Shortlist**, or **Archive** to move the captured document. It rechecks the source, ID and current location before PATCHing **only** `location`, then reads back Reader’s actual location. It keeps the Note tab and draft, including newer text typed while the move is pending. Changed locations require review; an uncertain move requires Refresh and never automatically retries. Reader can fall back to an account’s enabled default, which is shown honestly. `new` is labelled **Inbox / New**, never Later; other/unknown locations remain explicit.
- **Trash** in the location dropdown opens the existing **Delete from Reader** confirmation naming the document, video URL, and Reader ID. **Cmd-click** the Trash item to skip the prompt; normal click still requires **Delete document**. Trash uses DELETE, not a `location: trash` update. Deletion includes the document's highlights and their notes. Cancel/Escape preserves the draft; confirmed deletion also keeps any unsaved local note in this tab for copying. It cannot be saved until a matching document exists again and any replacement conflict is reviewed. No automatic re-save occurs.
- The **More** (ellipsis) menu contains readable **Open in Reader**, **Options**, and **Summaries** actions. Both menus support arrow keys, Home/End, Escape and Tab; dismissal, navigation and identity changes close stale menus. Refresh remains directly accessible in the header.
- Hover the collapsed launcher for 300 ms to see a temporary, read-only summary peek. Enter the peek to read/select text; leaving closes it after a short grace period. It never changes the Summary/Note selection, focus or draft, and it is suppressed while the normal panel is open or working. Clicking the launcher pins the normal panel with its previous tab/draft. Peek reads use the existing bounded lookup, never save or regenerate summaries, cache at most 20 videos for up to a minute (15 seconds for an unavailable summary), and stop on navigation, hidden tabs or identity/credential changes. A peek’s own newly linked ID does not cancel its response. Older saves do not start background polling. New saves use the bounded summary schedule below.
- Deletion rechecks the captured document's source, title, note, and update timestamp. Changes require review and fresh confirmation. After HTTP 204, the panel checks the same Reader ID again before reporting deletion. If Reader still lists the document, the panel keeps the saved indicator and shows an error. Confirmed removal (or an already-absent document) invalidates matching IDs and saved flags, including canonical URL aliases; a newer replacement save is retained. Authentication/rate/network failures keep drafts and never report unconfirmed success. An uncertain deletion must be checked with Refresh before retrying.
- The [Reader API](https://readwise.io/reader_api#document-delete) documents `DELETE /api/v3/delete/<document_id>/` and `204` success. Reader's [app documentation](https://docs.readwise.io/reader/docs/faqs#can-i-restore-documents-that-ive-previously-deleted) describes device-specific Trash, but does not establish recovery behavior for API deletions. This extension offers no Undo or recovery promise. Preflight checks are not atomic with either note updates or deletion; another client can change a document between requests.
- Unsaved drafts are retained per video in this tab through YouTube navigation, dismissal, switching Summary/Note views, remounts, refresh, and pending requests. Edits typed during a save remain unsaved after that save completes. Drafts are held in memory: copy or save them before a full page reload, tab close, browser crash, or extension reload. The tab requests the browser's leave-page warning when drafts are dirty; the browser controls whether that warning is shown.
- Every save first re-reads the captured Reader document, verifies its source video, and compares its note with the editing baseline. If it changed, compare the Reader note and choose **Use Reader note** or **Keep my draft for next save**, then save explicitly. Reader's public API has no atomic conditional update: another client can still change the note between this check and the PATCH. Concurrent saves through this extension are serialized.
- Newly saved videos retain a canonical video URL → Reader document ID mapping. Existing/externally saved videos are matched by source URL in one page of up to 100 Reader `video` documents per panel lookup. **Search next 100 videos** continues manually. There is no automatic full-library scan or save on navigation/panel open. Older videos can require multiple clicks; documents Reader classified outside `video` are found only if their ID was retained by this extension. Deleted/stale IDs are verified and discarded before discovery.
- Panel reads are capped locally below Reader's list limit. HTTP 429 cooldowns honor `Retry-After` (at least one minute) and survive service-worker restarts. Only a transient video-identity rejection gets one automatic read retry after 250 ms, cancelled on navigation or dismissal; writes and ordinary panel offline/auth/rate errors are never automatically retried. New-save summary checks have their own bounded retry schedule below. A failed or timed-out note write may have reached Reader: the draft stays intact, and **Refresh** checks the actual note before another attempt.
- Background requests validate the extension, top frame and YouTube origin, then read Chrome's current tab URL before Reader operations, including after queued work and before a note/delete write. The sender's original context URL may refer to a previous video or Home; it is not used as current video identity. A different current or pending video rejects the request, while the Reader document's exact ID and source checks remain in place. This uses the existing tabs permission.

![Reader panel with mock summary, tags, and Document Note](docs/reader-panel-mock.png)

The previews use a mock YouTube layout and mock Reader data, captured before the trash action was added. [Dark Note preview](docs/reader-panel-dark-note-mock.png).

Location mapping references: Reader’s [API list values and PATCH semantics](https://readwise.io/reader_api), [official CLI location support](https://docs.readwise.io/tools/cli#move-documents-to-archive-later-or-shortlist), and [Reader location workflows](https://docs.readwise.io/reader/guides/filtering/syntax-guide). The API’s LIST table and official CLI include `shortlist`; its PATCH table currently omits it. The extension sends the literal `shortlist` value and verifies readback rather than assuming the move succeeded. Account behavior still needs live manual validation; tests use fixtures and never move real documents.

The panel currently targets standard desktop/mobile watch and live pages, and hides during fullscreen playback. Shorts and embeds retain the existing save/playback controls. Polling older saves, tag editing, transcript/highlights, and Ghostreader chat are outside this version.

### Extension architecture

- `manifest.json` defines script order and frame scope. `playback-core.js` owns playback preferences, band geometry and temporary rates. Options and the overlay use the same calculations. The live player owns its normal rate. Only an explicit speed adjustment changes the default rate.
- `content.js` handles player discovery, pointer interaction and rendering. Resolve card links again when a page reuses a thumbnail. Recheck identity before painting an asynchronous result. Leave unchanged controls alone during pointer motion.
- `background.js` owns persisted save flags. Other surfaces can give immediate feedback and listen for storage changes. Keep network calls outside the per-destination write queues. Reader flags, document IDs and deletion markers share one storage update in `reader-service.js`. A failed local update after a confirmed save must never cause another remote write.
- `backup.js` copies both Chrome storage areas and all seven IndexedDB stores. It keeps raw keys and values, including cleared fields, instead of rebuilding them through display or sync APIs. The worker compresses and encrypts the whole file locally. Restore validates the file before replacement, uses one transaction per database and checks every record and preference afterward. On a write or verification error it attempts to roll back and checks the previous state.

### Development checks

Increase `version` in `manifest.json` once per PR that changes the extension. Use a minor bump for features and a patch bump for fixes. The Settings footer shows the running version. With a local Git checkout, `npm run check` compares it to `origin/main` or the local `main` branch. Changes limited to documentation, tests or the hosted site can keep the current version.

The unpacked extension runs directly from this folder. Use Node.js 24 and the locked dependencies. `npm run check` checks script references, load order and syntax, then runs the offline Node suite. Use `npm test` to run just the suite. [Cloud and iOS checks](apps/README.md#verification) exercise the shared library and account workflows.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run check
git diff --check
```

Run the browser suites with Playwright and Chromium. They use isolated profiles and fixtures, including a real unpacked extension in a disposable profile. They do not access your browser profile or require account tokens. To direct screenshots and generated browser fixtures elsewhere, set `MVS_TEST_OUTPUT`. Set `TMPDIR` separately for temporary Chromium profiles.

Run `node --test tests/backup.browser.cjs` for the Settings round trip alone. It downloads from one profile, restores into a fresh install, compares raw storage independently, restarts Chromium and opens the restored library. It also exercises replacement in a populated profile.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
npm run test:browser
```

An existing Playwright module/browser can be supplied with `PLAYWRIGHT_MODULE` and `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. For a focused playback check, run `node --test tests/youtube-speed.browser.cjs`. This exercises keyboard control, hover restoration, live settings, narrow screens, dynamic players, recycled cards and DOM mutations during pointer motion. Other browser checks cover SPA drafts, late fetch/save responses, external note conflicts, explicit clearing, inert remote HTML, remounts, dismissal/focus/keyboard tabs, host capture/bubble shortcut isolation, native text/selection and composition, all theme modes/live system changes, opaque hover contrast, drag/clamping/resize, fixed save/error/conflict geometry and success expiry, all header icon actions, tag overflow, viewport bounds in light/dark/mobile/short windows, and existing playback/one-click save. The default screenshot directory is `output/playwright/`. These checks do not validate YouTube's live DOM or Reader's live authenticated responses; a manual smoke test in a separate test profile is still needed before release.

The Note editor is a script-free, same-origin iframe with a native textarea, so keyboard events have their own browsing-context path rather than being retargeted to the shadow host on YouTube. Tests exercise event isolation and native defaults; real OS clipboard/IME and live site/browser-extension combinations still need manual testing.

`tests/reader-panel.test.js` also runs the actual panel controller against a small Node DOM/editor fixture. Together with `tests/reader.test.js`, it covers deletion confirmation/cancellation, exact identity, changed documents, retained drafts, SPA and late responses, credential changes, cache invalidation, already-absent documents, uncertain outcomes and inert remote titles without launching a browser or making network requests.

Location/menu/peek fixtures additionally cover location-only PATCH bodies and verified results, conflicts/fallback/uncertainty, pending-move drafts and navigation, keyboard/dismissal, temporary hover caching, own-discovery storage events and inert summary HTML. The browser scenarios include narrow-view geometry and peek focus/draft checks.

## Saved-card Reader previews

On Home, subscriptions, search, channel and other supported YouTube card layouts, hover an already-saved card's Reader bookmark icon for 300 ms to show its summary. The icon keeps its existing click-to-save/open behavior. Keyboard users can focus the Reader icon and press **ArrowDown** to enter the preview; **Escape** closes it and returns focus. Move into the popover to read or select text. It uses the existing **System / Light / Dark** theme, fits the viewport, and reserves a fixed area for loading, summary, confirmation and error states. The live-page panel and playback controls work independently.

- Only cards already marked saved are eligible. Scrolling and hovering unsaved cards do not request summaries or save anything. Hover intent is cancelled on departure, and leaving the popover gets a short grace period. Cached summaries are held for up to a minute, capped at 50 videos; Refresh bypasses this cache. Credential and saved-document changes invalidate it. Late replies are ignored after card recycling, departure or YouTube navigation.
- Known document IDs use a direct Reader lookup. Older locally saved cards without IDs share **one page of up to 100 video documents per minute across the extension**, including worker restarts. There is no hover pagination or whole-library scan. If an older save cannot be linked, use Reader or the live-page panel's manual search. Externally saved videos without a local saved indicator are not discovered eagerly.
- **Delete from Reader** opens a confirmation naming the exact video and Reader ID; Cancel is focused by default. **Cmd-click** the trash button to skip this prompt. Confirmation includes deletion of highlights/notes and offers no Undo promise. The extension rechecks the current YouTube page and challenges the isolated card context before requests, including after document preflight and before DELETE. A changed, ambiguous, removed or recycled card cancels the operation. Card requests have a separate target flow; watch-page mutation guards remain strict.
- Explicit Refresh and confirmed Delete share one request lifecycle: focus moves to the stable popover body before the clicked control is disabled or hidden, and automatic hover/focus departure cannot dismiss that pending action. Refresh bypasses cached data and keeps the updated result or error visible without another hover; repeated activation is ignored. Initial hover-only reads retain ordinary leave/cancellation behavior. Explicit Close, Escape, outside click, navigation, recycled cards and credential changes still dismiss/invalidate the session. This avoids native focus-out races that previously closed the popover after 180 ms during a slow refresh or before DELETE was sent.
- Deletion verifies the captured document ID, source video, note, title and update timestamp. Changed documents require Refresh and fresh confirmation. The hover panel reports success only after the exact ID receives `DELETE /api/v3/delete/<id>/` with HTTP `204`, followed by an uncached lookup confirming that ID is absent/deleted. A missing preflight target sends no DELETE and is shown explicitly; a DELETE `404`, a still-present document, or failed verification never becomes success or a red deletion marker. Saved flags stay intact on these unconfirmed paths. Refresh is required before another confirmation; no mutation automatically retries. Reader may take time to reflect an accepted deletion, so a still-present readback means unverified, not proof the DELETE was rejected. This verifies the matched Reader ID, not every document in the library. Existing dirty Document Note drafts remain in their tabs, including when a card is deleted elsewhere. No automatic re-save occurs.
- A confirmed successful extension deletion leaves a **red filled slashed bookmark** with the tooltip “Deleted from Reader by this extension. Click to save again”. This is a custom inline SVG, consistent with the existing icons; no SF Symbols dependency is used. The recent per-video record persists across navigation/reloads (up to 2,000 canonical videos), applies to duplicate cards, and takes precedence over stale saved flags. Absence, failed or uncertain deletions do not invent deletion history. An intentional successful re-save or newer verified Reader presence clears the marker. This records only what the extension knows, not global Reader history.
- API limits and persisted cooldowns are shared with the live-page panel. Missing or unready summaries and failures are shown explicitly. Data is rendered as plain text, and credentials remain in the background worker. No permissions or runtime dependencies are added.

Node fixtures cover card surfaces/aliases, saved eligibility, hover cancellation, caches, stale replies, card validation, keyboard/Escape, deletion, errors and watch-page draft preservation. Real YouTube markup, text selection, positioning and layout stability still need a manual browser check. The previous full disposable Chromium suite failed before test bodies; the focused in-app browser interaction checks below are separate.

The hover deletion regression fixtures also connect the actual card controller to the actual background guard and Reader service with synthetic Chrome messaging and HTTP responses. They assert the exact method, URL, ID and status path, including cases where no DELETE is issued, Reader rejects DELETE, or HTTP 204 is followed by a still-present record. Transport-only fixtures do not exercise native focus; the browser reproduction below covers that boundary without modifying a real Reader library.

A focused in-app browser test additionally reproduced the confirmation focus race with real pointer/focus events and an 800 ms mock preflight. Before the fix, native focus-out from the hidden Delete button started the close timer, the popover closed, card validation failed, and no DELETE was sent. Afterward it stayed open through the actual background/service route, sent one exact mock DELETE, required HTTP 204 and absent-ID readback, and showed success; a mock 401 stayed visible as an error. Native keyboard confirmation also passed with the production closed shadow-root mode. The earlier full Playwright suite was not rerun. These focused checks use a temporary localhost fixture and synthetic credentials/data; pointer automation uses a test-only open root for locator access, while production roots remain closed. They do not load an extension into the user's browser or validate live YouTube markup/Reader behavior. [Recorded mock browser traces](docs/reader-hover-delete-native-traces.txt).

![Corrected hover deletion in the isolated mock browser](docs/reader-hover-delete-fixed-mock.jpg)

To reproduce offline, run `node tests/reader-card-interaction-fixture.cjs`, serve only `output/hover-interaction-fixture` on loopback, and open `hover.html?delay=800&open=1`. Focus the mock bookmark, press ArrowDown, click trash and confirm. The trace is visible in the page; `outcome=unauthorized` or `outcome=still-present` tests error paths. The optional third script argument supplies an old card UI Git revision for a before/after comparison (second argument is the output directory). All API responses are in memory, outbound fetch/navigation is blocked by the fixture, and no real Reader credentials are used.

For Refresh, add `action=refresh`; `outcome=unauthorized` simulates a rejected read. Native pointer checks reproduced the previous disabled-button blur/dismissal, then verified an 800 ms refresh stayed open for both updated data and a visible 401 error. The shared-lifecycle deletion check also passed again. [Refresh mock traces](docs/reader-hover-refresh-native-traces.txt).

![Slow refresh stays open in the isolated mock browser](docs/reader-hover-refresh-fixed-mock.jpg)


## Recent saves

The repository includes the private Watchlater website on ChatGPT Sites, with durable descriptions, notes, history, migration and click-to-play embeds. See [Watchlater setup and storage](docs/recent-saves-website.md). Pairing leaves the local history in place.

**Refresh**, **Open in Reader**, **Save video to Raindrop** and **Send to Downie** share one icon row in that order, with the same 5px gap throughout and no divider; the thumbnail stays unobstructed. The row has no shared background, border or shadow. It retains the YouTube controls’ 28px buttons, 14px icons, green saved/sent treatment and hover/feedback states. Dark mode keeps the pale icon colors; light mode uses the card’s existing text, green accent and error colors for contrast. The actions follow the existing Raindrop/Downie visibility settings and local saved/sent indicators. Raindrop uses the existing token and optional default tags and collection in Options (Unsorted by default). Downie opens a separate background protocol handoff tab to keep Recent saves in place; the browser may ask to open the installed app. “Sent” records the browser handoff, not a completed download or verified app installation. Failed/uncertain actions show a toast and are never retried automatically. The extension page never reads credentials.

Recent saves and YT Lists are separate legacy pages. Open `chrome-extension://<extension-id>/watch.html` or `chrome-extension://<extension-id>/feed.html` using the ID from `chrome://extensions`. **Sync and export** on Recent saves manages the website connection and local JSON export. Existing history and channel lists stay intact. Saving to Reader from the overlay, Summaries or its sidebar no longer adds a Recent saves entry. Reader saves from YT Lists still do.

A muted **viewing timer** sits directly beside the title. Click it to choose 1–180 minutes with the wheel, arrow buttons, keyboard or direct input, then **Start**. The popover also has **Pause**, **Resume** and **Reset**. **Settings → Summaries → Default viewing timer** starts at 15 minutes and remembers your configured default; a one-off session duration does not change it. One shared timer uses a persisted deadline across tabs/reopens/sleep. At time-up a dismissible reminder appears on visible YouTube pages, even with Recent saves closed. It never pauses playback, closes tabs or plays sound. Existing optional alarm support is reused when available; no new permissions are requested. [Behavior, checks and limitations](docs/recent-saves-viewing-timer.md).

Recent saves keeps **Saved** in the footer and hides the internal **Checked** date/time. Known video lengths appear as small thumbnail badges (`12:34` or `1:02:03`); unknown/live lengths stay blank. YT Lists passes its existing duration metadata. Older entries can use matching durations already in local YT Lists caches, without fetching old videos or changing Reader data. Reader's reading/listening estimates are not used as video runtime. [Duration behavior and mock browser checks](docs/recent-saves-durations.md).

Each linked card has **Mark as watched** beside Trash. It updates only Reader’s `reading_progress` to `1` (100%), verifies the exact document before the write and reads back progress before showing **Watched**. Notes and location stay unchanged. Already completed cards show **Watched**; failed or uncertain updates show an error and never retry automatically. Refresh checks Reader’s current progress. The local page and hosted Watchlater source both support the action.

The page shows **12 cards per page**, newest first, with two substantial cards side by side or one column when narrow. Large lazy thumbnails and titles both open YouTube directly. Each card has its channel close below the title, a flat custom location menu, Reader icon, full cached summary, Saved footer, and a Trash icon. Per-card Refresh sits at the left of the destination icon row. Trash stays in the footer and matches the row’s 28px control and 14px icon size. Visible tags and field labels are removed; Reader’s actual tags are untouched. The location trigger has no hover background. Its text aligns with the title/channel edge; the styled menu supports arrows, Home/End, typeahead, Enter/Space, Escape, Tab and outside dismissal, with checked location and captured-target guards. Both Trash entry points use the same exact-document confirmation and verified deletion flow. **Cmd-click** either the footer Trash button or the location menu’s Trash item to skip confirmation; normal click keeps the prompt. Cancel returns focus to the originating control. Cmd-click uses only the Command/Meta modifier and keeps the same preflight checks, pending lock, error feedback and deletion verification; it keeps the same document identity and conflict checks when a rate limit delays deletion.

Thumbnails request YouTube’s maximum-resolution image (normally 1280×720) instead of the previous 320×180 source. Only missing, failed or undersized images step down through standard/high/medium; resolutions are not fetched in parallel. Images remain lazy, with a fixed 16:9 area. If all sources fail, the area stays clickable and shows “Thumbnail unavailable”. [Resolution/fallback checks and limits](docs/recent-saves-thumbnails.md).

- **To watch** includes last-known Inbox/New, Later, Shortlist and unknown locations; verified Archive, Feed, missing and deleted documents are excluded. **Later**, **Shortlist**, **Archive** and **All saves** provide separate views. All saves includes missing matches but excludes confirmed deletions. Library is a Reader grouping, not a location value.
- This is extension-owned history, not a Reader import. One-time migration keeps retained local YouTube save flags/known IDs only. Previously discarded flags cannot be reconstructed; externally opened Reader documents are not imported. Unknown IDs/titles are explicit. Watch-page manual lookup can link older saves. Opening/browsing never scans Reader, saves anything or fetches YouTube metadata.
- IndexedDB history has no application age/count cutoff. Pagination reads at most 13 index entries for 12 cards. The separate summary cache holds at most 200 documents, 64,000 characters each, with an excerpt label when truncated. Cache eviction never removes save history. Clearing extension data, uninstalling or browser quota/eviction can affect local history. Atomic storage failures are reported, including partial success when Reader saved but history failed. The extension never repeats a save after a local storage error.
- Card refresh checks one retained ID. **Refresh this page** captures the current cards and checks at most 12 known IDs with fresh sequential Reader reads, then updates the cache and re-queries the current filtered local page. It does not reload the browser, import history or regenerate summaries. Unlinked entries are skipped. Shared persisted read budgets allow 18 list requests per minute locally; authentication errors stop the batch. During a rate limit, individual and page refreshes queue per video and respect Reader’s cooldown. Repeated requests share one entry. A fresh Reader result received while waiting satisfies the request without another lookup. Page/filter changes cancel remaining checks. Completion reports the number checked, since the filtered page may fill with other cached rows afterward.
- Moves use location-only PATCH, preflight conflict checks and verified readback. The extension uses cached Reader details for Trash confirmation. A local SHA-256 fingerprint covers the Reader ID, source video, title, notes, location and tags. The extension checks the update time separately. If only progress, summary or the timestamp changed before you chose Trash, you can delete on the first attempt. A newer timestamp at or after that click still stops deletion, even if the request was queued. Older cached cards with notes may need one review because their fingerprint includes the timestamp. Fingerprints stay out of the website export and the card UI. Cards without a fingerprint normally use one initial Reader lookup. During a cooldown they can queue using local details. When Reader becomes available, a missing or mismatched title, unseen notes, or an unverified or newer update time stops the deletion for review. Confirmation tickets are single-use and expire after two minutes.
- Each confirmed deletion checks the exact document before DELETE. After HTTP 204, a fresh lookup must show that same Reader ID is absent or marked deleted before the card disappears. If Reader still lists the document, the card stays visible with an error. Use Refresh to check again before deciding whether to retry. The check and deletion are separate requests, so changes between them remain possible.

Search keeps the last settled results or empty message visible while the next local query computes, without a loading flash; stale replies cannot replace the current view. The visible helper line and search-input focus decoration are removed; the input keeps its label and keyboard editing, and other controls retain focus indicators. Search filters retained titles, channel names, Reader tags and available cached summaries as you type (180 ms debounce), across the full retained history and the selected location view. Words can match across those fields; matching ignores case and repeated whitespace. Unfetched or evicted summaries are not searched, and no Reader requests run for search. Click a channel name to apply an exact full-name filter, combined with the query/location; the visible channel chip clears that filter, **Clear** removes query/channel/tag filters, and the empty-state reset returns to **All saves**. Reader tags appear inline beside the channel with a tag symbol, and stay absent when none are cached. Click a tag for an exact whole-tag filter (including multiword tags); its chip removes only that filter. Tag, channel, query and location intersect. Long/many tags wrap within a bounded scroll area. Cached tags survive summary-only refreshes for the same document; an explicit empty tag list clears them. Each criteria change returns to page one. Channel filtering uses the retained display name, not a YouTube channel ID.

**Refresh this page** is a plain text control beside **YT Lists**; the borderless search field occupies its former toolbar position. Routine notices appear in a fixed bottom-right toast for six seconds, pausing while hovered, keyboard-focused or the page is hidden. Toasts announce politely without taking focus. Actionable errors stay in a separate dismissible notice and on the affected card; deletion errors stay in their confirmation dialog. Reduced-motion preferences disable the short toast entrance. [Search/toast checks and limitations](docs/recent-saves-search-toasts.md).

A cached extension Trash action uses two Reader reads and one DELETE. After refreshing 12 cards, the local budget allows three verified deletions before further actions queue. If verification hits a rate limit, only the lookup is retried. First automatic summary checks take priority over queued deletions, followed by summary retries and optional card refreshes or hover lookups. New summary checks share the durable cache. Cards awaiting deletion skip automatic summary checks and page refreshes.

Summary refreshes, confirmed deletions and location changes in the extension that hit local pacing or a Reader 429 stay greyed out with a retry time. The collapsible **Pending changes** notice lists requests across filters and pages. **Undo** on a card or in the notice cancels that request before processing starts. A move rechecks the previous location before writing. If the write may already have succeeded, the worker only checks the result. The queue persists in the Chrome profile and resumes via alarms and worker startup, even after closing Recent saves. Alarms may run late while Chrome is asleep. Every retry checks the account, saved video and document version again. Changed documents require review. An interrupted or ambiguous DELETE triggers a read-only check for absence. If the document still exists, the card shows an error and requires a fresh decision.

Recent saves thumbnails and titles open YouTube directly. For inline playback in the extension, use **Summaries → Review**. [Player identity, watch history and the earlier Error 153 trial](docs/recent-saves-embed-feasibility.md).

Run `npm ci --ignore-scripts --no-audit --no-fund` then `npm test`. Tests cover indexed history/cache/API safety, custom-menu keyboard/stale identities, toolbar routing/reuse/races and floating-shortcut activation/settings/remounts, alongside existing playback/save/note/SPA behavior. Offline browser fixtures are generated with `node tests/watch-browser-fixture.cjs`; serve only `output/watch-browser` on loopback. `index.html` uses mock Reader data; `launcher.html` tests the isolated floating shortcut, positions, visibility/fullscreen and routing. `?mode=empty`, `?mode=unlinked` and `?mode=layout` provide focused states. Outbound connections/navigation are blocked, thumbnails are synthetic, and no real credentials are used. [Recorded checks and limits](docs/watch-list-native-checks.md).

![Recent saves with styled location menu](docs/recent-saves-menu-mock.jpg)
