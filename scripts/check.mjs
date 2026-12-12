// Check unpacked extension wiring as well as standalone scripts that may only
// run on one site. No browser, bundler or installed extension required.
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { Script } from 'node:vm';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const read = file => readFileSync(file, 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const files = new Set([manifest.background.service_worker, manifest.options_ui.page]);
const checkPlayback = scripts => {
  for (const consumer of ['content.js', 'options-ui.js', 'options.js']) {
    if (scripts.includes(consumer)) {
      assert(scripts.slice(0, scripts.indexOf(consumer)).includes('playback-core.js'),
        'Load playback-core.js before ' + consumer);
    }
  }
};
for (const { js } of manifest.content_scripts) {
  checkPlayback(js);
  js.forEach(file => files.add(file));
}
for (const page of readdirSync('.').filter(file => file.endsWith('.html'))) {
  const scripts = [...read(page).matchAll(/<script\b[^>]*\bsrc=["']([^"']+)["']/gi)].map(match => match[1]);
  checkPlayback(scripts);
  scripts.forEach(file => files.add(file));
}
for (const match of read(manifest.background.service_worker).matchAll(/importScripts\(([^)]*)\)/g)) {
  for (const [, file] of match[1].matchAll(/["']([^"']+)["']/g)) files.add(file);
}
for (const file of files) read(file);
for (const directory of ['.', 'tests', 'scripts']) {
  for (const name of readdirSync(directory).filter(name => /\.[cm]?js$/.test(name))) {
    if (!name.endsWith('.mjs')) {
      const filename = join(directory, name);
      new Script(read(filename), { filename });
      continue;
    }
    const result = spawnSync(process.execPath, ['--check', join(directory, name)], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(1);
  }
}
