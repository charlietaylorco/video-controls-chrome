# Backup and restore in Settings

These screenshots show version 1.33.0 in Chromium. The round-trip test uses disposable profiles and synthetic records. Select an image to inspect it at full size.

## Backup in Settings

The selected navigation item, both actions and the separate setup requirements should be visible together.

[![Backup section in dark mode with Export backup and Restore backup actions](settings.png)](settings.png)

## Export

The first password field has focus. Connection tokens are included by default so an export can restore existing connections.

[![Export dialog with empty password fields and the connection token switch on](export.png)](export.png)

## Review before replacing data

Check that the counts, token status, replacement warning and both actions are legible in light mode and at a narrow width. The test exports one record in each displayed category.

[![Light mode review at 1280 × 720 showing the counts and replacement warning](review.png)](review.png)

[![Dark mode review at 360 × 600 with both actions visible](small-review.png)](small-review.png)

## Reproduce

Follow the [browser test setup](../../README.md#development-checks), then run this command from the repository root with `MVS_TEST_OUTPUT` set to a writable directory for screenshots.

```sh
node --test tests/backup.browser.cjs
```

Compare the four PNGs under `$MVS_TEST_OUTPUT/backup/` with these references. The export date and time change on each run. The [test](../../tests/backup.browser.cjs) also compares both storage areas and every IndexedDB store after restore and again after a browser restart.
