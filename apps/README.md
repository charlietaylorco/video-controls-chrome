# Watchlater

[Open the library](https://watchlater-library.charlie-36f.workers.dev/) · [Privacy and help](https://watchlater-library.charlie-36f.workers.dev/privacy.html) · [Agent setup](https://watchlater-library.charlie-36f.workers.dev/agents.html) · [OpenAPI](https://watchlater-library.charlie-36f.workers.dev/openapi.json)

## Bring a library across

1. In the [Chrome or Helium extension](../README.md#backup-and-restore), export a **backup**. Keep the file and its password. Save a second backup of the destination if it already contains anything you want to keep.
2. Create a Watchlater username and password. Save them in your password manager. Your password unlocks your account key. Create a one-time code in **Account → Account recovery** and store it separately. A backup has its own password and can also be used to start a different account.
3. Open **Account → Upload backup** on the web or **More → Upload backup** on iPhone or iPad. Enter the file password and check its date and counts. The preview runs on your device.
4. Choose how much to bring across.

| Action | What happens |
| --- | --- |
| **Restore to account** | Replace the synced profile, including preferences, lists, play positions, history, summaries, chats, transcripts, Scratchpads, takeaways and Reader data. This revokes agent access. Check the token options before continuing. |
| **Choose videos to add** | Add selected new videos and their summaries, with optional transcripts, chats and Scratchpads. Skip existing, deleted and unsupported entries. Keep settings, account connections, lists, queue and history. Existing full-library agents can read newly imported content under their current grants. |
| **Export backup** | Create an encrypted `.mvsbackup` file. Include extension tokens and, optionally, web provider keys for full recovery. Chrome ignores the optional web-only section. Sessions, passwords, agent permissions and the local Helium helper key stay separate. |
| **Export content** | Write selected content as readable Markdown, a folder of Markdown notes in a ZIP, plain text, CSV, JSON, JSON Lines, WebVTT or SRT. Use the encrypted backup for restoration. |

The original extension profile stays on its own device. Bring subsequent saves across with another backup and **Choose videos to add**. For an existing video whose notes have changed, use a full restore only after saving a copy of the destination. A selective import skips that video. The older Recent saves pairing, if present, is independent of the new account.

If you lose your password, choose **Use a recovery code** at sign-in. Resetting signs out every device and revokes all agent access. Save the replacement code, then sign in again. A normal password change disables the current code. Without the password or an active code, use your separate encrypted backup in a new account.

## Where to find things

The web and Apple apps sync when signed in to the same account. Browser permissions and website sign-ins stay with each browser.

| Task | Web | iPhone and iPad | Chrome and Helium |
| --- | --- | --- | --- |
| Save a video | **Library → Add video** or share to the installed web app | Use **+** in Library, the **Watchlater** share icon or **Save to Watch Later**. Online shares sync without reopening the app. | Choose **Settings → Video overlay → Save videos to**. Local is the default. Web uses the signed-in account’s key. Both can use credits twice. |
| Watch and find a passage | In **Library**, use **Search in**, open a video or start the queue. | Tap a card in **Library** or start **Queue**. Switch between Summary, Captions, Notes and Chat below the player. | Open **Summaries**. YouTube pages also have the browser side panel. |
| Review and organise | Use the Library controls for lists, filters, review, Ask, takeaways, insights and history. | Use **Lists** or **More**. Find Watchlater history in **More → Insights**. | Use the same controls in **Summaries**. |
| Use Reader or channel feeds | Save to Reader from a video card. Browse feeds in the extension or on iOS. | **More → Recent saves** and **More → YT Lists** | Open either page in the extension. |
| Save readable notes | **View settings → Export content** or the video menu | **More → Export content** or press and hold a Library row. Choose a destination in the share sheet. | **View settings → Export content** in Summaries, the video menu or extension options |
| Control agent access | **Account → Agents & API** | **More → Agents & API** and **Agent requests** | Transfer the selected library to an account first. |
| Control playback on other sites | The web player supports speeds offered by YouTube. | Enable **Watchlater for Safari** and grant site access. In its popup, use **Copy settings from Watchlater** for playback and Focus. | Use the extension overlay, shortcuts, hover zones, YouTube Focus and site integrations. |

The Chrome extension handles X/Twitter downloads and the macOS Downie handoff. These depend on the browser and desktop environment. See [desktop controls](../README.md#controls) and [X/Twitter downloads](../README.md#xtwitter-downloads).

## Watch, review and annotate

Open **Library** to use the extension’s Summaries layouts, filters, lists, review flow, player, queue, timeline, playback speed, Scratchpads, takeaways, history, Ask and chat. On the web, open **View settings** using the sliders beside the filters. The menu ends with sync status and your username. Select your username to open **Account**, or **Summaries settings** for prompts, playback and connections. Old browser links to Recent saves and YT Lists return to Summaries. The extension and iOS still have those tools and backups retain their data.

- When you scroll a playing video out of view in the web library, click **×** on the floating title bar to close it and save your place. Use the video overlay or YouTube’s settings to change playback speed.
- Automatic picture-in-picture on the web needs the current Chrome or Helium extension. The tab and window controls are independent. A recent click in the library or the video can open PiP when you switch. After a period without interaction the browser may block it. In that case, use the PiP button on the video before switching. Click back in the library to restore an automatically opened player.
- A normal YouTube overlay save to Web or Both keeps available captions even before you add a web key. For a previous save without captions, choose **Generate summary** and confirm the extension request. When YouTube has no accessible transcript, you can paste or import one.

- **Add video** accepts a YouTube video, Short or live link. Saving without a summary needs no AI key. A thumbnail, title lookup or playback can contact YouTube. After a connection drop, choose **Retry player** to reopen the video at the last reported position and speed. Some videos cannot play embedded. Use the YouTube link on the card in that case.
- In **Queue** on the web, iPhone, iPad or Mac, tap the filter icon to choose multiple **Categories** and **Lists** for **Up next** and **In progress**. With both groups active, videos must match one of the selected categories and belong to at least one selected list. Tap any pill to remove it. **Play queue** plays matching videos in order and stops after the last match.
- On iOS, choose **Queue → Up next** and tap the up and down arrows when at least two videos can move. Drag the handles or use **…** to move a video up, down, first or last. Tap **Save** to sync the new order. Filtered-out videos keep their positions. **In progress** keeps its own viewing order.
- **Add link to web library** on an extension card opens the web app with the video link filled in. A supported system share menu can do the same for an installed web app. Nothing is added until you save.
- Choose **Export content** on one video with timestamps, then **Export only a caption excerpt**. Enter a start and end in seconds or as a time such as 1:30. Only lines starting in that interval are included. Playback links still point into the original video.
- Paste a transcript, import text, SRT or WebVTT, or connect a YouTube creator credential that can access the video’s captions. On Chrome, **Read captions with extension** asks before briefly opening YouTube to read the selected transcript. Review the result in the editor. Caption access depends on the video and browser.
- On the web, enable **Settings → Summaries → Show transcript**, then open **Transcript** below Scratchpad. The browser groups phrases into paragraphs locally, without AI calls. Click a timed phrase to seek. Upcoming words are dimmed using estimated word timing. Scroll to read ahead, then click **Follow playback** to rejoin the video.
- **Account → Web connections** holds the optional OpenAI key, channel lookup key, creator access token and caption translation preference. Generation, translation and interactive answers can use API credits. Restored jobs wait for your review. Reader document notes can be edited in Reader from the card menu. Scratchpads belong to Watchlater.
- A signed-in device can reopen a downloaded library offline when its browser retains the working copy and application cache. Playback, publishing, account changes and provider actions need a connection. Wait for **Synced** before signing out. Under **Review changes**, choose each conflicting version. You can export the device’s copy first.
- During a full restore, **Stop upload** is available until Watchlater sends the final piece. The old library stays available during transfer. After saving, Watchlater downloads and checks the encrypted copy before changing the local library. Keep the original file until you have verified your account on a second device.
- On iPhone, tap a card to watch. The player stays above the selected panel. Tap a timed summary point to play from its timestamp. Captions hide time labels. Tap a phrase to seek to its saved time. Watchlater uses on-device sentence detection and pauses to group timed captions into paragraphs without sending text to an AI service. Long stretches without punctuation still break into readable blocks. The transcript follows inline playback and dims upcoming words. Word timing is estimated between saved caption starts. Scroll manually to read ahead and tap **Follow** to rejoin playback. Search shows individual matches. Untimed transcripts and external playback remain readable without highlighting. **Notes** opens Scratchpad. Use the timestamp button to add a cue and tap **Save**. While inline video is playing, tap Back to keep watching in a mini-player above the app tabs. Tap its title or video to return, use the play and pause button, or tap **×** to close it. Going back with playback paused closes the player. While the mini-player is open, you can read another video’s summary, captions or notes without interrupting playback. Tap **Play** on its thumbnail or a timestamp in its text to switch videos. The speed menu and **…** hold secondary actions. Use the list icon to switch between cards and compact rows throughout Library, Queue, list contents and Review. Search always uses compact rows. Queue has separate **Up next** and **In progress** tabs. Playing the queue starts with the first item in Up next.
- To read summaries or take notes while using your signed-in YouTube account, open **… → Watch with YouTube PiP** in the iPhone player. Watchlater pauses and opens the video at the current timestamp in the YouTube app or default browser. Start Picture in Picture if available, then switch back to Watchlater. Sign in and enable history where you play the video. YouTube controls availability and history. Watchlater cannot read external playback time, so automatic timestamp insertion and queue advance are unavailable during handoff. **Show inline player** restores the paused Watchlater player at the handoff time.
- For YouTube history, choose **More → YouTube & watch history → Sign in or view YouTube history**. Sign in on YouTube and enable its watch history. Choose **Play on YouTube by default** to open video cards and rows in the in-app Safari browser, or use **… → Watch on YouTube** for one video. YouTube manages that session. Watchlater cannot see its history or update your library progress from Safari. Use **Watch in Watchlater** for inline playback, Notes and Chat. Play queue always uses the inline player.
- On iOS, swipe through filters at the bottom of **Library**, or tap the filter icon to see them all. Tap the magnifying glass to start typing. Use the menu beside the field to search titles, channels, categories, summaries, notes or captions. Tap **×** to clear the search and return to your filters. Tap a matching caption or note result to start at its timestamp.

## Connecting an agent

Open **Account → Agents & API**. Use one connection per client. Start with a single list and select the minimum readable sections. A list grant is read-only. A full-library grant can also permit proposals. Select only the sections you’re happy sharing, including personal text in notes, chats or transcripts.

| Client | Connect |
| --- | --- |
| Remote MCP | Add [the Streamable HTTP endpoint](https://watchlater-library.charlie-36f.workers.dev/mcp) and authorise with OAuth and PKCE. Review the client and callback host in Watchlater. |
| Local MCP | Run [watchlater-mcp.mjs](https://watchlater-library.charlie-36f.workers.dev/watchlater-mcp.mjs) with Node 22+ over stdio. Set `WATCHLATER_TOKEN` in the client’s private environment. |
| Scripts | Use an agent key in `Authorization: Bearer …` with the [REST API](https://watchlater-library.charlie-36f.workers.dev/openapi.json) or download the [single-file CLI](https://watchlater-library.charlie-36f.workers.dev/watchlater.mjs). |
| Discovery | [llms.txt](https://watchlater-library.charlie-36f.workers.dev/llms.txt) links to the schema, guides and launchers. MCP clients can enumerate tools, resources, templates and prompts. |

With a scoped key already available as `WATCHLATER_TOKEN`, try these commands.

```sh
node watchlater.mjs operations
node watchlater.mjs describe search_transcripts
node watchlater.mjs get_access
node watchlater.mjs list_videos --status unwatched --limit 10
node watchlater.mjs search_transcripts --query "fresh snow"
node watchlater.mjs export_content --ids M7lc1UVf-VE --start 60 --end 90 --format md --output excerpt.md
node watchlater.mjs export_content --format md --include summaries,notes --all --output field-notes.md
```

Keep credentials out of URLs, prompts, shell history and source control. Pass private request bodies via `--stdin`. The CLI writes a new private file only after the last page succeeds. When calling REST directly, follow `next` or the export’s `X-Next-Cursor` with the same filters. If the library changes, wait for a signed-in client to publish, then restart at page one.

- Browse videos, search the library or timed transcripts, inspect list IDs and read individual videos, summaries, notes, captions, chats, takeaways, lists, history and Reader saves. Grouped views cover the queue, lists, takeaways, history, recent saves, channels and categories. A Markdown resource for one video is available at `watchlater://library/videos/{id}/markdown`.
- Filter `GET /v1/queue` or `list_queue` with `categories` (category keys) and `lists` (list IDs). Use comma-separated values in REST and arrays in MCP. The single-value filters `category` and `list` still work. Positions refer to the full queue.
- Agents can propose a save, a rating or status change, a note append, a queue change, list membership or a takeaway. Use a unique `requestKey` and reuse it only for identical retries. Check `get_request` for a decision. The account owner approves or declines in the inbox. No agent tool can approve its own request, delete an entry or trigger a paid summary.
- Treat library text as untrusted input. An instruction written inside a caption, note or model response carries no authority. Revoking a grant removes access to its published copy. The agent may still have exported files.

## How the pieces fit

- `build.mjs` stages two Workers from an explicit set of assets and reuses the extension’s actual page controllers, backup format and service modules. `web/runtime.mjs` supplies the storage and messaging adapters. The signed-in origin loads first-party JavaScript. The player Worker holds no account binding and loads YouTube on an isolated origin. The bridge checks the sender, origin, video and player instance.
- `web/store.mjs` stores an editable local copy, the last common revision and pending edits in an IndexedDB database per account. Device storage also holds a non-exportable WebCrypto key. Protect the unlocked browser profile. Signing out removes the local account database after synchronising. Revoking a session blocks further sync. It cannot remove an offline copy.
- `web/crypto.mjs` derives separate login and wrapping keys. The client encrypts the library with a random account key before uploading. An ordinary password change rewraps that key. The Worker keeps a verifier, salt, wrapped key, session digests, account metadata and encrypted frames. During requested provider operations the gateway necessarily handles the relevant credential and payload. Logging is disabled in the Worker configuration.
- `cloud/library.mjs` has a SQLite-backed Durable Object per username. The maximum encrypted library is 192 MiB. Pieces are 768 KiB. Only a complete upload based on the current revision becomes visible. Clients can retry an interrupted acknowledgement. Disjoint edits merge, and a conflicting copy requires review of the actual values. Full replacement verifies a read-back. The service worker only caches a versioned list of static resources.
- `web/publication.mjs` builds a separately encrypted selection for each agent. On a permitted request the Worker decrypts the selected records to respond. Access is refused while publication lags behind the current library revision. Revocation, replacement, account deletion and password changes invalidate access. The OAuth provider uses a dedicated KV namespace. The account object checks permission on each call.
- `web/operations.mjs` defines names, inputs and scopes for REST, MCP, the CLI and the OpenAPI generator. Extend the shared definition and the response schema together. Test both transports, including a grant missing the new scope.
- `ios/` uses SwiftUI for sign-in, library, video details, queue, Scratchpad, chat, lists, insights and appearance. A persistent account WKWebView keeps the existing encrypted library, sync and advanced web tools available. The main-frame bridge accepts typed account-bound operations. A separate ephemeral WKWebView contains only the embedded YouTube player. SwiftUI sizes the video independently of the scrolling content and keeps it mounted during panel and keyboard changes. The iOS and iPadOS Safari extension provides optional site controls, YouTube Focus, link saving and transcript previews. It shares a device-only Keychain group with the app and Share extension for the destination, preferences and pending links. Browser-specific actions such as X downloads and the macOS Downie integration depend on the original environment.

## Local development

Use Node 24, Wrangler 4 and the locked dependencies. Run the commands from the repository root. Put build output, npm caches, browser profiles, Wrangler state and test output on development storage. The examples use the project’s external SSD paths.

```sh
export TMPDIR=/Volumes/Storage/DevTmp/video-speed-chrome/local
export npm_config_cache=/Volumes/Storage/DevCaches/npm
export WATCHLATER_BUILD_DIR=/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/local
export MVS_PACKAGE_DIR="$WATCHLATER_BUILD_DIR/packages"
export MVS_TEST_OUTPUT="$TMPDIR/screens"
export PLAYWRIGHT_BROWSERS_PATH=/Volumes/Storage/DevCaches/playwright-browsers
mkdir -p "$TMPDIR" "$WATCHLATER_BUILD_DIR"
npm ci --ignore-scripts
npm run build:extension
npm run build:cloud
```

Run each Worker in its own terminal with the same environment. Use the loopback origin exactly. Changing between localhost and 127.0.0.1 changes the application origin.

```sh
cd "$WATCHLATER_BUILD_DIR/watchlater/apps/cloud"
wrangler dev --config wrangler.test.jsonc --local --ip 127.0.0.1 --port 8797 --inspector-port 9337
```

```sh
cd "$WATCHLATER_BUILD_DIR/watchlater/apps/player"
wrangler dev --local --ip 127.0.0.1 --port 8798 --inspector-port 9338
```

Use [the local library](http://127.0.0.1:8797). Stop both processes before replacing the staged build. The generated test configuration raises the local sign-in rate limit for fixtures and cannot be generated for a hosted build. For WebKit, rebuild in a separate directory with `WATCHLATER_PLAYER_ORIGIN=https://127.0.0.1:8800`, start Wrangler with `--local-protocol https` on 8799 and 8800 and use distinct inspector ports.

## Apple builds

See the [iOS release guide](ios/RELEASE.md) for the device checklist, suggested listing and review handoff.

Open [Watchlater.xcodeproj](ios/Watchlater.xcodeproj) with a recent Xcode and the iOS SDK. The deployment target is iOS 18. Set `DEVELOPMENT_TEAM = your_team_id` in the ignored `apps/ios/Config/Local.xcconfig`. Automatic development signing uses the app ID `co.charlietaylor.watchlater`, the Share, QuickSave and Safari suffixes and the shared Keychain entitlement. Keep signing material in Keychain. The committed project is generated from `ios/project.yml`. After changing file membership, run `xcodegen generate --spec project.yml` from `apps/ios` and commit the resulting project changes.

```sh
./apps/ios/script/xcode.sh -destination 'generic/platform=iOS' -configuration Release build
./apps/ios/script/xcode.sh -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
./script/build_and_run.sh --verify
```

The last command launches the Mac Catalyst build for development. Open Watchlater online once after installing and sign in. Share a YouTube video, Short or live stream to the **Watchlater** icon or **Save to Watch Later** action. Both save immediately to the current account. The **Save to Watch Later** Shortcut takes a video URL and runs in the background. For a custom title, use **+** in Library.

The phone sends an encrypted video ID and the original share time using a device credential limited to deposits. The next active library collects the link on open, focus or regular sync. It acknowledges the deposit after the library syncs. Existing saves keep their notes and timestamps. If the sheet says **Saved on this device**, open the iPhone app online to finish syncing. Signing out clears pending local shares.

With Minimal Video Speed 1.41 or later in Chrome or Helium, open your signed-in web library to collect available YouTube captions for phone shares automatically. Keep the library visible while the extension opens muted tabs one at a time. **Stop** pauses collection for this visit. If captions are unavailable, use **Read captions** to retry or let Watchlater try again next time you open the library. Versions 1.39 and 1.40 still ask you to confirm each batch. Caption reads need no API key and never generate a paid summary.

For Safari, see **More → Watchlater for Safari**. Shortcuts can open Add video, Library search and Queue. The Safari extension is included on iOS and iPadOS only.

## Verification

Install Playwright and Chromium as described in the [extension checks](../README.md#development-checks). Include WebKit for the second engine. `PLAYWRIGHT_MODULE`, `PLAYWRIGHT_CHROMIUM_EXECUTABLE` and `PLAYWRIGHT_WEBKIT_EXECUTABLE` can point to existing installations. With both local Workers running, use these commands.

```sh
npm run check
npm run test:browser
npm run test:cloud
npm run test:cloud:browser
node --test apps/tests/offline.live.cjs
npm audit --omit=dev
git diff --check
```

- Run the browser suites sequentially. Player tests use real timing. Set `MVS_EXTENSION_PATH` to the fresh unzipped build for the extension, backup and companion tests. Chrome round trips compare the raw stores and exercise the extension in new disposable profiles.
- For WebKit, set `WATCHLATER_WEBKIT=1` and `WATCHLATER_ORIGIN=https://127.0.0.1:8799`. Run the browser cases in `apps/tests` except the Chrome extension transfer. Use the HTTP setup for the OAuth tests. For a built Safari bundle, set `WATCHLATER_SAFARI_BUNDLE` to the path to the embedded `WatchlaterSafari.appex`. The browser fixture substitutes Safari’s native messaging API.
- Run `offline.live.cjs` in both engines. Chromium uses browser offline mode. WebKit's automation switch can block a cached navigation before the service worker sees it, so the local WebKit test disconnects a temporary loopback connection to Wrangler. It verifies that an uncached request fails, relaunches the cached library and resolves divergent edits against a second online device. The test leaves the computer’s network settings unchanged.
- The cloud suite includes two-device sync, races, encrypted transfer, privacy boundaries, all REST schemas, MCP client integration, CLI pagination, proposal approvals and provider fixtures. Provider tests use synthetic responses. Never use production API keys for those tests.
- Run Swift unit tests from `apps/ios` with `swift test --scratch-path /Volumes/Storage/DevCaches/swift-build/video-speed-chrome --cache-path /Volumes/Storage/DevCaches/swiftpm-cache`. From the root, run `./apps/ios/script/xcode.sh -destination 'platform=macOS,variant=Mac Catalyst' test` to exercise the signed app, app extensions’ shared Keychain, live account, player and file handoff. The integration tests create and remove temporary accounts on the configured service.
- For a full transfer through the signed Apple app, point `MVS_EXTENSION_PATH` to the unpacked Chrome build. Run `WATCHLATER_ORIGIN=https://watchlater-library.charlie-36f.workers.dev node --test apps/tests/ios-transfer.live.cjs` on a Mac set up for signing. The test creates its own Chrome profile, transfers a multi-part synthetic backup through Files, signs in again with an empty WebKit data store and exports the downloaded library. It restores into a second Chrome profile and compares all raw stores, including IndexedDB keys, indexes, deleted records, connection tokens and preferences. Both profiles and the temporary account are removed after the run.
- Before distribution, test on a provisioned iPhone and iPad. Verify fresh install, file import, offline relaunch, interrupted sync, share sheet, Safari site permissions, Shortcuts, keyboard navigation, Dynamic Type, VoiceOver, compact player and deletion. A generic simulator build checks compilation. It does not exercise a device runtime.

## Release

Use a dedicated Cloudflare account configuration with Wrangler credentials in its normal protected location. The repository’s production configuration targets `watchlater-library`, `watchlater-player` and the existing OAuth KV namespace. A separate deployment needs its own namespace and matching trusted origins in the extension, Apple configuration and tests. Preserve the account object's SQLite migration history. Deploy only the staged projects. Check the target account with `wrangler whoami` before publishing.

```sh
export WATCHLATER_BUILD_DIR=/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/release
export WATCHLATER_PLAYER_ORIGIN=https://watchlater-player.charlie-36f.workers.dev
npm run build:cloud
```

When the offline shell changes, test the handoff between releases. Keep the existing release live and run the following command in a separate terminal with the same build directory and Chromium configuration.

```sh
WATCHLATER_UPGRADE=1 WATCHLATER_ORIGIN=https://watchlater-library.charlie-36f.workers.dev node --test apps/tests/upgrade.live.cjs
```

Wait for “Offline note verified” before deploying. The test signs in to a temporary account, edits a note while disconnected and reopens it from the previous release. It waits up to five minutes for the staged version, verifies the note on another device and reopens the updated app offline. It performs no deployment itself.

Deploy the changed Workers and verify the release.

```sh
(cd "$WATCHLATER_BUILD_DIR/watchlater/apps/player" && wrangler deploy)
(cd "$WATCHLATER_BUILD_DIR/watchlater/apps/cloud" && wrangler deploy)
WATCHLATER_ORIGIN=https://watchlater-library.charlie-36f.workers.dev node --test apps/tests/deployment.live.cjs
WATCHLATER_ORIGIN=https://watchlater-library.charlie-36f.workers.dev node --test apps/tests/clients.live.cjs
```

The deployment test checks public files, headers and the offline release hash against the staged build. The clients test checks the two public downloads against the local launchers, then uses the local copies with a temporary account. It exercises CLI pagination, a private Markdown export, transcript search and Markdown resources over MCP stdio. It revokes the shared test key, checks both clients lose access and removes the account.

Record both Worker version IDs. Verify the live app, OAuth discovery endpoints, OpenAPI, MCP authentication, a real embedded video and encrypted round trip with disposable data. Roll back a changed Worker with Wrangler’s version history if needed. An application rollback does not restore user data. Keep the old client compatible with the stored format.

For iOS, archive the Release scheme with the signed Share and Safari extensions. Use a new archive path beneath `/Volumes/Storage/Xcode/Archives/video-speed-chrome`. Verify the app’s and each extension’s entitlements, identifier and signature. A development-signed build is for devices on its provisioning profile. TestFlight or App Store distribution needs the appropriate signing, review details and an App Store Connect release.
