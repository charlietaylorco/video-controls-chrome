# YouTube playback inside Watchlater

## Review in Summaries

Choose **Watch here** or a timestamp to load the standard YouTube player. Press Play inside the player to begin. Opening Review, stepping between summaries and marking videos do not load players. Moving away from a video removes its frame. The video title and **Open on YouTube** remain available when the uploader disables embedding. Timestamp links retain a direct watch URL.

A plain iframe on an extension page omitted the HTTP referrer. The earlier trial in Recent saves produced [YouTube error 153](https://developers.google.com/youtube/iframe_api_reference#onError). At that time the extension lacked request-header permissions. Recent saves continues to open videos directly on YouTube.

The extension now has the [declarativeNetRequest permission](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) for caption retrieval and host access to www.youtube.com. Review uses these existing permissions to provide [the installed app’s identity](https://developers.google.com/youtube/terms/required-minimum-functionality#api-client-identity-and-credentials). The HTTPS referrer contains the hyphenated manifest name and the runtime extension ID. A temporary session rule matches only this extension as initiator, this tab, a subframe and the exact case-sensitive player URL. Each load owns its rule and removes it on load or cancellation. This requires no hosted page, account credentials or extra permissions.

## Checks and limits

- In a signed-out temporary Helium profile, a public demo played in Review. A timed link started playback at the selected point. Network and player startup can still stall. The direct YouTube link preserves the chosen timestamp.
- In a signed-in Helium profile with history enabled, an autoplay trial did not appear in History. Playing the same video via YouTube’s own Play button and pausing at 30 seconds put it first under Today. A separate video blocked embeds at the uploader’s request.
- This is a profile-specific observation. [YouTube documents native playback for public view counts](https://developers.google.com/youtube/iframe_api_reference#playVideo) and separately documents [watch history settings](https://support.google.com/youtube/answer/95725). Watchlater neither reads nor writes the user’s YouTube History.
- The automated tests use local player fixtures to check request scope, cancellation, timestamps, navigation and failure paths. They do not access a signed-in account or assert that a real view was recorded.
