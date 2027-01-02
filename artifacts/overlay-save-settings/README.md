# Watchlater overlay save settings

Open the PNGs directly or view them below. These screenshots cover [the destination selector](https://github.com/charlietaylorco/video-controls-chrome/pull/132) and [web summary generation](https://github.com/charlietaylorco/video-controls-chrome/pull/133) in Chrome.

To reproduce, load the extension in a clean Chromium profile and open **Settings → Video overlay → Save videos to**. Switch between the three options. The helper text should change immediately and the selected value should survive a reload. No video click or API key is needed for this check.

## Local extension

The default keeps the sidebar and summary in the browser.

![Local extension selected in the light settings layout](local.png)

## Web app

At a 350 px viewport, the selector sits below the description. The key requirement and save-only shortcut remain readable.

![Web app selected in the narrow dark settings layout](web-narrow.png)

## Both

The description explains that both keys may be charged.

![Both selected with the credit warning](both.png)
