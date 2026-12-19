import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

if (process.platform !== 'darwin') throw Error('This installer targets Helium on macOS.');
const repo = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
// Chromium derives an unpacked, keyless extension's ID from its absolute path.
const id = createHash('sha256').update(repo).digest('hex').slice(0, 32)
  .replace(/./g, c => String.fromCharCode(97 + parseInt(c, 16)));
const name = 'local.mvs.youtube_summary';
const dir = path.join(homedir(), 'Library/Application Support/net.imput.helium/NativeMessagingHosts');
const launcher = path.join(dir, name);
const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
const wrapper = '#!/bin/sh\nexec ' + quote(process.execPath) + ' ' + quote(path.join(repo, 'scripts/luna-host.mjs')) + ' "$@"\n';
const config = JSON.stringify({ name, description: 'Watchlater YouTube summaries', path: launcher,
  type: 'stdio', allowed_origins: ['chrome-extension://' + id + '/'] }, null, 2) + '\n';
mkdirSync(dir, { recursive: true });
for (const [file, value, mode] of [[launcher, wrapper, 0o700], [launcher + '.json', config, 0o600]]) {
  if (!existsSync(file)) writeFileSync(file, value, { mode, flag: 'wx' });
  else if (readFileSync(file, 'utf8') !== value) throw Error('Existing native host differs at ' + file);
}
console.log('Helium native host ready for', id);
