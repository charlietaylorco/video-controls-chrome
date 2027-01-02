# Watchlater for iPhone and iPad

The signed development build is for devices covered by its provisioning profile. Use [Xcode’s distribution flow](https://developer.apple.com/documentation/xcode/distributing-your-app-for-beta-testing-and-releases) for a TestFlight or App Store build. Keep the signing team and the Keychain group consistent across the app, Watchlater Share, QuickSave and Watchlater for Safari.

## Suggested store listing

**Watchlater**

Video notes and captions

Save a YouTube video from the share sheet and pick it up when you have time. Put a few videos in your queue, group them into lists and keep a Scratchpad beside each one.

Find a passage by searching your notes, captions or summaries. Tap a timestamp to jump back to the video. Turn a useful idea into a takeaway or export the passage as a Markdown note with a link to the original moment.

Your Watchlater account keeps your library in sync with the web app. Bring an encrypted backup from the Chrome extension, restore your whole library or add just the videos you choose. You can also make a fresh backup in Files.

Add captions from text or a subtitle file. Optional summaries and chat use your own OpenAI API key and may incur charges. Playback and cloud services need an internet connection. Some videos can only play on YouTube.

## Device checks before distribution

Use disposable accounts and original sample notes. Keep passphrases, keys, device identifiers and personal library content out of screenshots and test reports.

| Test | Expected result |
| --- | --- |
| Install on a provisioned iPhone and iPad. Create a personal test account. Save a public, embeddable YouTube link. | The title and thumbnail appear. Play, pause, seek, change speed, rotate the device and return to the queue. Check resume position on a second device. |
| Open a summary with both timed and untimed points. Try a long point, a caption and a matching search result. | Summary times follow the text. Captions have no visible time labels. Check that a sentence spanning several cues stays together, including across a page boundary. Tap the timed point or caption to seek. Untimed points stay readable without a playback action. |
| Play a long transcript. Seek to a later page, jump back, pause, change speed and manually scroll ahead. | The active paragraph stays in view. Upcoming words are muted, and progress stops on pause. Manual scrolling pauses automatic following until you tap Follow. Search and untimed text remain readable. |
| Add a Scratchpad line beginning with a timestamp. Paste timed captions. Search each source. | Tapping a timestamp opens the correct video at that point. Hidden lists stay private to their own list view. |
| Export a full backup to Files. On a second account, open the file, enter a wrong password, then preview it correctly. | A wrong password makes no changes. Check selected import and full replacement separately. Compare video counts, note text, chats, settings and queue order. |
| Interrupt an upload, reconnect, retry, then edit the same note on two devices while one is offline. | A partial upload leaves the original library intact. A conflicting edit requires review. Reopen after syncing and compare the chosen text on both devices. |
| Play a video on a small iPhone. Switch to Notes, type, dismiss the keyboard, save and switch to Captions. | Check for a moving picture and working controls throughout. Tap a caption phrase, then return using Back. |
| In More, open YouTube & watch history. Sign in on YouTube with a test account that has history enabled. Turn on Play on YouTube by default and play a video from Library. | Verify the video appears in that account’s YouTube history. Tap Done and open the same card’s menu to watch in Watchlater. Check that the inline player and Scratchpad still work. |
| With autoplay on, open another video while the mini-player is running. Browse its captions and edit a note. | The original video continues. Expanding it prompts you to save or discard unsaved edits. Tap Play or a timestamp on the new page to switch playback once. |
| Open Queue and change tabs. Switch to compact rows and visit Library, a list and Review. | Up next preserves queue order. In progress shows unfinished videos. Each screen follows the same layout choice. Verify row actions and search timestamps. |
| Filter Up next to show the first and third of three videos. Tap the up and down arrows, drag the third video to the top and save. | Clear the filter. The middle video is still second. Check the same order on another synced device. Repeat with the move menu and cancel to discard the change. |
| Go back during inline playback, switch tabs, open Library search and type. | The video stays visible and keeps playing. The keyboard, search controls and mini-player don't overlap. Pause and resume, tap the preview to return, then pause and go back to close it. |
| Play a video and choose Watch with YouTube PiP. Start PiP in the signed-in app or browser if available and return to Watchlater. | Check Summary and Notes with only one video playing. Verify YouTube history in the same account. Show inline player should restore the video paused at the handoff time. |
| Share a link from Safari and from the YouTube app. Allow the Safari extension on a single video site. | Use both the Watchlater icon and the Save to Watch Later action. With the app closed, check the web library for one entry with the original share time. Verify the action glyph in light and dark modes. Repeat offline and reopen the phone app to sync. Verify speed controls, caption preview where available, and disabling the extension. |
| Run Save to Watch Later from Shortcuts with a video URL and verify Watchlater stays closed. Open the Add video, Queue and Search actions. Export a short caption excerpt, then an encrypted backup. | The three navigation actions open their intended screens. Files and the system share sheet receive two separate documents. Cancel and retry sharing. |
| Test a narrow phone, landscape, iPad multitasking, VoiceOver, larger text, hardware keyboard, dark mode and Reduce Motion. | Search, prompts, media controls, permission explanations, restore confirmation and account deletion remain reachable and legible. |
| Revoke a list-scoped agent, remove a device and delete the test account from Account. | The old agent and signed-out device cannot sync again. Check sign-out and offline relaunch on each device that retained a local copy. |

## Review handoff

1. Set the next build number in [project.yml](project.yml), regenerate the project and repeat the [release checks](../README.md#verification). Archive with a new external path. Inspect the bundled provisioning profiles, Keychain entitlements, privacy manifests and signatures for all four targets.
2. Supply the release owner’s support contact and a support page. Review the public [privacy and recovery guide](https://watchlater-library.charlie-36f.workers.dev/privacy.html) and the account deletion path. Complete [App Privacy](https://developer.apple.com/help/app-store-connect/manage-app-information/manage-app-privacy/) with the actual providers and regions enabled at release. Include the embedded player, optional connections and account-linked data in the assessment.
3. Review [export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/) for the version being distributed. The app uses HTTPS, the device Keychain and Web Crypto for library and backup encryption. No exemption is assumed here.
4. Provide Apple with a working, isolated review account through App Store Connect and keep the service available during review. See [Apple’s review guidelines](https://developer.apple.com/app-store/review/guidelines/). Use synthetic notes, timed captions and saved summaries. Keep personal credentials and billable provider keys out of the account. Document the optional provider setup and any features needing special access.
5. Capture screenshots on the intended device sizes. Show the library, timestamped notes, queue, search results and export preview. Submit only after the release owner approves the build, privacy answers, support details and listing.
