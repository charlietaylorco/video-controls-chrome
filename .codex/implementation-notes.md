# Watchlater release handoff

The [product guide](../apps/README.md) covers restore, account recovery, permissions, API usage and release checks. See the [Apple checklist](../apps/ios/RELEASE.md) before distribution.

## Active releases

| Component | Evidence |
| --- | --- |
| [Library](https://watchlater-library.charlie-36f.workers.dev/) | Worker `watchlater-library` version `8d67505a-72dc-46f7-8218-5ae2efb5da0a`. The public build from `92fde14` has offline hash `bf52f005d0a4c564`. |
| [Player](https://watchlater-player.charlie-36f.workers.dev/) | Worker `watchlater-player` version `ae305bc1-b09b-4ae8-92e7-b7464b2e1e04`. Use the Library to load it. The player expects a trusted parent. |
| Chrome 1.39.0 (local build) | `/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/quick-share-01a2d692/local/chrome/watchlater-chrome-1.39.0.zip` has SHA-256 `db795aba154d40f64b2ff2310b13a6bed564970eced4ea8bee3bf40d3cd48136`. Clean rebuild matched. Tested unpacked in Chromium. |
| iOS 1.0.0 (8) | Signed development Release installed and launched on the paired iPhone. The Shortcuts metadata and action icon mask were checked in the built product. |
| Chrome 1.38.2 (previous build) | `/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/web-save-pip-01a2c944/chrome/watchlater-chrome-1.38.2.zip` has SHA-256 `4b93362e18f6a8e0257ce9ffd8d2d1cb404b67df55c24d593e14c3a548c3a583`. Clean rebuild matched. No store submission. |
| Chrome 1.38.1 (previous build) | `/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/web-pip-captions-01a2c944/chrome/watchlater-chrome-1.38.1.zip` has SHA-256 `1525754b0c0493eaa329aeba87eaaeb429eb2009902360524dde14980d98e80f`. Clean rebuild matched. No store submission. |
| Chrome 1.38.0 (previous build) | `/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/overlay-destination-01a2c944/chrome/web-summaries/watchlater-chrome-1.38.0.zip` has SHA-256 `86bca5e8a999002f4df9af487714fadb48501a23f0be518dbf09642023ac96ac`. The clean rebuild matched. No store submission. |
| Chrome 1.36.1 (previous build) | `/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/queue-main-01a2c944/chrome/watchlater-chrome-1.36.1.zip` has SHA-256 `056dacaacc6ca6f05b4675ff831f631cdd5e5c8f7a8a1954e8c6dfa3f3423cee`. Tested unpacked in a clean profile. No store submission. |
| Chrome 1.34.0 (previous build) | `/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/chrome/release-a37f726/watchlater-chrome-1.34.0.zip` has SHA-256 `b768cc18ae2e626db55fba9ff176bf98928aadbc716befe2717e250f41151c6d`. The clean release build produced the same ZIP. |
| iOS 1.0.0 (1) | `/Volumes/Storage/Xcode/Archives/video-speed-chrome/Watchlater-1.0-bcd57cc.xcarchive` and `/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/ios/bcd57cc/Watchlater-1.0-development.ipa`. IPA SHA-256 `2bc57985e11b25b93789a8738dae40cb462c7a70c5d11432b40c246c69c58171`. Signed for development. The earliest of the three embedded provisioning profiles expires on 28 August 2027. |

On YouTube, the sparkle defaults to Local extension. Web app uses its own OpenAI key and Both generates independently in each library. Both can use credits twice. Command-click or Ctrl-click saves without generation. The signed-in Watchlater player keeps the extension’s speed controls and hides its local save buttons. An account does not automatically sync the Chrome profile. Bring it across with an encrypted backup. Any older Recent saves pairing is independent. Web and iOS then sync independently of Chrome. Selective import keeps existing and previously deleted entries unchanged. Save a separate backup before replacing an account. Passwords, recovery codes, sessions, device-only helper credentials and agent grants are separate from a portable backup.

Only the signed-in client can publish selected fields to agents. A stale publication pauses access. The Worker can decrypt that selection when serving an authorised agent. Agent proposals require a decision from the account owner. Avoid sharing token values in diagnostics. Provider calls can use API credits.

## Background sharing

- [PR #141](https://github.com/charlietaylorco/video-controls-chrome/pull/141) adds an encrypted submission queue. The iPhone needs one signed-in online launch to register a device key. The app icon, action row and Shortcut share the same delivery path. A receiving client saves the original timestamp and acknowledges the link after sync. Offline shares fall back to the local Keychain. The Safari popup keeps its existing local flow.
- The live Library passed the closed-phone browser test, 68 asset checks, both client checks, offline relaunch and conflict recovery. Signed Catalyst passed the live CryptoKit and Keychain tests. The confirmed two-video caption test used synthetic YouTube pages. Physical share sheet appearance and a real Shortcuts invocation remain manual checks.
- The live upgrade check saw only the old cache during rollout. A loopback replay with both exact production shells preserved the offline note on another device and reopened offline under the new version. Previous Library Worker `fc7606ac-c9ca-48b5-8c04-5d70b89c2b95` used offline hash `97eb749ee0b8a11d`. Player unchanged.

## Web navigation, captions and PiP

- Version 1.38.2 shares the fresh YouTube caption read for one Both click. Each library still generates independently. In a disposable Helium profile, one click produced one request per mock provider, no prompt and a web summary that synced to a second profile. The deployed library already supports this exchange.
- A library click does not reach a cross-origin YouTube embed through postMessage. After a denied PiP request the extension can relay a still-active gesture to the requesting document. With no recent interaction Chromium can still reject PiP. Helium tests used synthetic video, real tab and window changes and a return from a closed window. Reload the unpacked extension and refresh existing YouTube and library tabs.

- [PR #135](https://github.com/charlietaylorco/video-controls-chrome/pull/135) moves sync and account access to the bottom of View settings. Old web bookmarks for Recent saves and YT Lists lead to Summaries. The iOS bridge still opens the original tools. Preserve the shared records when changing backups.
- Normal overlay saves keep available captions before web key setup. For older saves, Generate summary offers one confirmed caption read for that video. Reload the extension and reopen existing tabs to use the new companion scripts.
- Browser focus events from the extension distinguish tab changes from window switches even while YouTube has keyboard focus. Checked actual Chromium PiP with synthetic video and both mixed preference combinations. Tested caption recovery and second-device sync with simulated generation.
- An offline edit survived the live change from `238ce4183d115400` to `97eb749ee0b8a11d` and reached a second browser. Previous Workers were Library `5d4965fd-271c-4c72-9f4c-67b5374b804a` and Player `dc89bff4-c498-429b-a069-8ad510d1b04b`.

## Overlay destinations and web summaries

- [PR #132](https://github.com/charlietaylorco/video-controls-chrome/pull/132) added the selector. [PR #133](https://github.com/charlietaylorco/video-controls-chrome/pull/133) added independent generation so removing the local key leaves Web app mode usable. Sign in and configure Account → Web connections in the same browser profile.
- A saved-only video can be summarised by clicking again. A missing key leaves the web video saved. Fresh captions are bound to one requesting web document and one video job. Local notes, keys and conversation history stay in the extension.
- Verified separate local and web results, the save-only shortcut and encrypted sync to another browser with simulated AI responses. The live Library preserved an offline note across the upgrade from `2b97e8e834f63213` to `238ce4183d115400`. Player unchanged.

## Web queue release · 2 January 2027

- The Library now includes [queue filters](https://github.com/charlietaylorco/video-controls-chrome/pull/128) and the floating-player fix from main. The Player was already current. The staged projects are in `/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/queue-main-01a2c944/release/watchlater/apps`.
- The combined build passed 635 extension unit tests, 50 cloud tests and 17 focused browser tests. These included local overlay saves, separation from the web account, queue filtering, playback, captions and encrypted backup transfer.
- Verified all 67 offline assets and the upgrade from `2af758cfda53a0c0` to `2b97e8e834f63213`. The live queue preserved ordering when filters were cleared. The hosted captions, real YouTube embed, API discovery, both launchers and access revocation also passed.

## Earlier checks and remaining boundaries

- A clean Git archive passed 629 extension unit tests. The packaged Chrome extension passed 259 browser cases. Rebuilding the ZIP from the release commit produced the same bytes.
- 49 cloud and client tests exercise account isolation, incremental sync, conflict resolution, interrupted uploads, recovery, full and selective imports, schema coverage, OpenAPI, the MCP SDK, agent approvals and portable exports.
- The browser suites passed 24 cases in Chromium and 22 in WebKit. These counts overlap. The recovery flow also passed four viewport checks. The iOS WebKit bridge fixture ran in portrait, landscape and split view at 820, 1180 and 510 pixels wide.
- The web caption release on 2 January 2027 came from [PR #127](https://github.com/charlietaylorco/video-controls-chrome/pull/127). A clean rebuild matched the staged projects in `/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/web-captions-01a2c944/release/watchlater/apps`. Both Workers served 100% of traffic. The queue update followed this release.
- The live upgrade preserved an offline note from `f46112ac4d96cf9e`, synced it to a second browser and reopened it offline under `2af758cfda53a0c0`. All 67 offline assets, both entry points, the service worker and player scripts matched the release. Both public launchers passed the grant and revocation checks.
- A real YouTube embed advanced the active caption and scrolled after a seek. A separate test with controlled playback checked word highlighting, paragraph breaks, hidden time labels, manual scrolling and click-to-seek.
- A tab moving into the background can flush a pending edit. WebKit can issue its last visibility change after `pagehide`, so the app stops scheduling requests when that event fires. The new page reads pending changes from IndexedDB, including after back/forward navigation.
- Chromium’s offline test uses the browser network switch. WebKit’s inspector can block a cached navigation before it reaches the service worker. The WebKit test cuts a loopback TCP connection to Wrangler and checks an uncached request fails before trying the offline share and reload flow.
- A live cross-platform test sent an encrypted Chrome backup of about 517 KiB through a signed Mac Catalyst build, Cloudflare and a fresh Apple session. A second Chrome profile restored the result and matched the complete saved stores, including index definitions. The test uses temporary credentials and deletes its Cloudflare account.
- Signed iOS Release archive and generic simulator build succeeded. The five Swift model tests and four Catalyst integration tests passed. Three tests passed on the paired iPhone using a separate temporary account. They exercised Keychain delivery, search and notes, backup preview, stale-restore rejection, restore and Markdown export. The YouTube player reported 1× on hardware. After testing, the Release build was installed and launched normally.
- The earlier `324ee51` Cloudflare deployment passed nine agent, client, player and metadata cases and six transfer, offline and recovery cases. Both downloaded launchers used the same permissions and stopped working after revocation. The project’s Run action launched the signed Catalyst app.
- No physical iPad or simulator runtime was exercised. Safari controls were exercised in WebKit with the signed extension’s resources, a test page and simulated native messaging. Verify Safari site access, share sheet, Shortcuts, VoiceOver, large type, playback on a selection of real videos and offline relaunch on devices before submitting. Provider actions used fixtures, apart from public YouTube metadata and player checks. No personal backup or paid provider account was used.
- No TestFlight or store submission. The development build is for provisioned devices. Obtain the distribution owner's review of the listing, support details, privacy responses and export compliance before distribution.
