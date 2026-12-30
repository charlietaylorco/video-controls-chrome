// Check unpacked extension wiring as well as standalone scripts that may only
// run on one site. No browser, bundler or installed extension required.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { Script } from 'node:vm';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { extensionModules } from './build-extension.mjs';

const read = file => readFileSync(file, 'utf8');
const manifest = JSON.parse(read('manifest.json'));

// One version per extension change set. Source archives have no branch to compare.
assert.match(manifest.version, /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/, 'Use major.minor.patch');
assert(manifest.version.split('.').every(n => Number(n) <= 65535) && manifest.version !== '0.0.0');
if (existsSync('.git')) {
  const base = ['origin/main', 'main'].find(ref =>
    spawnSync('git', ['rev-parse', '--verify', '--quiet', ref + ':manifest.json']).status === 0);
  if (base) {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
    const changes = git('diff', '--name-only', git('merge-base', base, 'HEAD'), '--',
      'manifest.json', ':(glob)*.js', ':(glob)*.css', ':(glob)*.html', 'icons/', ...extensionModules,
      'scripts/luna-host.mjs', 'scripts/luna-chat.mjs', 'scripts/luna-generation.mjs', 'scripts/luna-stream.mjs',
      'scripts/install-luna-host.mjs', 'scripts/youtube-summary.txt', 'scripts/youtube-chat.txt');
    const previous = JSON.parse(git('show', base + ':manifest.json')).version;
    if (changes) assert(manifest.version.localeCompare(previous, 'en', {numeric:true}) > 0,
      `Increase manifest.json version above ${previous} for this extension change.`);
  }
}

for (const icons of [manifest.icons, manifest.action.default_icon]) {
  for (const [size, file] of Object.entries(icons)) {
    const png = readFileSync(file);
    assert.equal(png.toString('hex', 0, 8), '89504e470d0a1a0a', file);
    assert.equal(png.readUInt32BE(16), Number(size), file + ' width');
    assert.equal(png.readUInt32BE(20), Number(size), file + ' height');
  }
}
const files = new Set([manifest.background.service_worker, manifest.options_ui.page, manifest.side_panel.default_path]);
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
for (const file of extensionModules) await import('../' + file);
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
