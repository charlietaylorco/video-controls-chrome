# Watchlater release handoff

The [product guide](../apps/README.md) covers restore, account recovery, permissions, API usage and release checks. See the [Apple checklist](../apps/ios/RELEASE.md) before distribution.

## Active releases

| Component | Evidence |
| --- | --- |
| [Library](https://watchlater-library.charlie-36f.workers.dev/) | Worker `watchlater-library` version `ab52a222-3ffd-4b3f-bf69-e6f1baaf45ec`. The public build from `d81ab62` has offline hash `2af758cfda53a0c0`. |
| [Player](https://watchlater-player.charlie-36f.workers.dev/) | Worker `watchlater-player` version `dc89bff4-c498-429b-a069-8ad510d1b04b`. Use the Library to load it. The player expects a trusted parent. |
| Chrome 1.34.0 | `/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/chrome/release-a37f726/watchlater-chrome-1.34.0.zip` has SHA-256 `b768cc18ae2e626db55fba9ff176bf98928aadbc716befe2717e250f41151c6d`. The clean release build produced the same ZIP. |
| iOS 1.0.0 (1) | `/Volumes/Storage/Xcode/Archives/video-speed-chrome/Watchlater-1.0-bcd57cc.xcarchive` and `/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/ios/bcd57cc/Watchlater-1.0-development.ipa`. IPA SHA-256 `2bc57985e11b25b93789a8738dae40cb462c7a70c5d11432b40c246c69c58171`. Signed for development. The earliest of the three embedded provisioning profiles expires on 28 August 2027. |

An account does not automatically sync the Chrome profile. Bring it across with an encrypted backup. Any older Recent saves pairing is independent. Web and iOS then sync independently of Chrome. Selective import keeps existing and previously deleted entries unchanged. Save a separate backup before replacing an account. Passwords, recovery codes, sessions, device-only helper credentials and agent grants are separate from a portable backup.

Only the signed-in client can publish selected fields to agents. A stale publication pauses access. The Worker can decrypt that selection when serving an authorised agent. Agent proposals require a decision from the account owner. Avoid sharing token values in diagnostics. Provider calls can use API credits.

## Checks and remaining boundaries

- A clean Git archive passed 629 extension unit tests. The packaged Chrome extension passed 259 browser cases. Rebuilding the ZIP from the release commit produced the same bytes.
- 49 cloud and client tests exercise account isolation, incremental sync, conflict resolution, interrupted uploads, recovery, full and selective imports, schema coverage, OpenAPI, the MCP SDK, agent approvals and portable exports.
- The browser suites passed 24 cases in Chromium and 22 in WebKit. These counts overlap. The recovery flow also passed four viewport checks. The iOS WebKit bridge fixture ran in portrait, landscape and split view at 820, 1180 and 510 pixels wide.
- The web caption release on 2 January 2027 came from [PR #127](https://github.com/charlietaylorco/video-controls-chrome/pull/127). A clean rebuild matched the staged projects in `/Volumes/Storage/DevCaches/watchlater/video-speed-chrome/web-captions-01a2c944/release/watchlater/apps`. Both Workers served 100% of traffic. Queue filters in #128 are outside this release.
- The live upgrade preserved an offline note from `f46112ac4d96cf9e`, synced it to a second browser and reopened it offline under `2af758cfda53a0c0`. All 67 offline assets, both entry points, the service worker and player scripts matched the release. Both public launchers passed the grant and revocation checks.
- A real YouTube embed advanced the active caption and scrolled after a seek. A separate test with controlled playback checked word highlighting, paragraph breaks, hidden time labels, manual scrolling and click-to-seek.
- A tab moving into the background can flush a pending edit. WebKit can issue its last visibility change after `pagehide`, so the app stops scheduling requests when that event fires. The new page reads pending changes from IndexedDB, including after back/forward navigation.
- Chromium’s offline test uses the browser network switch. WebKit’s inspector can block a cached navigation before it reaches the service worker. The WebKit test cuts a loopback TCP connection to Wrangler and checks an uncached request fails before trying the offline share and reload flow.
- A live cross-platform test sent an encrypted Chrome backup of about 517 KiB through a signed Mac Catalyst build, Cloudflare and a fresh Apple session. A second Chrome profile restored the result and matched the complete saved stores, including index definitions. The test uses temporary credentials and deletes its Cloudflare account.
- Signed iOS Release archive and generic simulator build succeeded. The five Swift model tests and four Catalyst integration tests passed. Three tests passed on the paired iPhone using a separate temporary account. They exercised Keychain delivery, search and notes, backup preview, stale-restore rejection, restore and Markdown export. The YouTube player reported 1× on hardware. After testing, the Release build was installed and launched normally.
- The earlier `324ee51` Cloudflare deployment passed nine agent, client, player and metadata cases and six transfer, offline and recovery cases. Both downloaded launchers used the same permissions and stopped working after revocation. The project’s Run action launched the signed Catalyst app.
- No physical iPad or simulator runtime was exercised. Safari controls were exercised in WebKit with the signed extension’s resources, a test page and simulated native messaging. Verify Safari site access, share sheet, Shortcuts, VoiceOver, large type, playback on a selection of real videos and offline relaunch on devices before submitting. Provider actions used fixtures, apart from public YouTube metadata and player checks. No personal backup or paid provider account was used.
- No TestFlight or store submission. The development build is for provisioned devices. Obtain the distribution owner's review of the listing, support details, privacy responses and export compliance before distribution.
