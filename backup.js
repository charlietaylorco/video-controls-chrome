// The complete profile backup is independent of the website's metadata export.
// Open both databases through their owners so schema upgrades also run on a
// fresh install. If a store is added, fail closed until the format covers it.
(() => {
  const schema = {
    luna: { version: 5, stores: { videos: 'id', library: null, history: 'session' } },
    reader: { version: 2, stores: { items: 'videoUrl', summaries: 'videoUrl', meta: null, cloudDirty: 'videoUrl' } }
  };
  const credentials = ['readerToken', 'raindropToken', 'recentSavesCloud'];
  const webKeys = Object.freeze(['openai', 'youtube', 'creator']);
  const fail = code => Object.assign(new Error(code), { code });
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const sameKeys = (actual, expected) => object(actual) && Object.keys(actual).length === Object.keys(expected).length &&
    Object.keys(expected).every(key => Object.hasOwn(actual, key));

  function check(condition) {
    if (!condition) throw fail('invalid_backup');
  }
  function validate(data) {
    check(object(data) && typeof data.withTokens === 'boolean' && Number.isSafeInteger(data.createdAt) && data.createdAt > 0);
    check(typeof data.version === 'string' && /^\d+\.\d+\.\d+$/.test(data.version));
    check(object(data.local) && object(data.sync));
    // Optional encrypted metadata. A web backup is still a format 1
    // extension backup. Only the web app restores this separate section.
    if (Object.hasOwn(data, 'web')) {
      const {web} = data;
      check(object(web) && typeof web.translateCaptions === 'boolean');
      check(Object.keys(web).every(k => ['translateCaptions','keys'].includes(k)));
      if (Object.hasOwn(web, 'keys')) check(object(web.keys) && Object.entries(web.keys).every(([k,v]) =>
        webKeys.includes(k) && typeof v === 'string' && v.length <= 1024));
    }
    for (const key of credentials) {
      check(!Object.hasOwn(data.sync, key));
      if (!data.withTokens) check(!Object.hasOwn(data.local, key));
    }
    for (const key of ['readerToken','raindropToken']) {
      if (Object.hasOwn(data.local, key)) check(typeof data.local[key] === 'string');
    }
    if (data.local.recentSavesCloud != null) check(object(data.local.recentSavesCloud));
    for (const key of ['readerDeleteQueue','readerSummaryJobs']) {
      const jobs = data.local[key];
      if (jobs != null) check(object(jobs) && Object.values(jobs).every(object));
    }
    for (const [name, { stores }] of Object.entries(schema)) {
      check(sameKeys(data[name], stores));
      for (const [store, keyPath] of Object.entries(stores)) {
        const rows = data[name][store];
        check(Array.isArray(rows));
        let previous = '';
        for (const pair of rows) {
          check(Array.isArray(pair) && pair.length === 2);
          const [key, value] = pair;
          // Primary keys are strings, in IndexedDB order. This also rejects
          // duplicate keys before a clear or write can occur.
          check(typeof key === 'string' && key > previous);
          previous = key;
          if (keyPath) check(object(value) && value[keyPath] === key);
        }
      }
    }
    return data;
  }

  function transaction(db, name, mode, run) {
    return new Promise((resolve, reject) => {
      const { version, stores } = schema[name];
      if (db.version !== version || db.objectStoreNames.length !== Object.keys(stores).length) throw fail('schema');
      const tx = db.transaction(Object.keys(stores), mode);
      const results = {};
      tx.oncomplete = () => resolve(results);
      tx.onabort = () => reject(tx.error || fail('storage'));
      try {
        for (const [store, key] of Object.entries(stores)) {
          const table = tx.objectStore(store);
          if (table.keyPath !== key) throw fail('schema');
          run(table, results);
        }
      } catch (error) {
        tx.abort();
        reject(error);
      }
    });
  }

  const readDatabase = (db, name, include) => transaction(db, name, 'readonly', (store, result) => {
    if (include && !include.includes(store.name)) return;
    const keys = store.getAllKeys(), values = store.getAll();
    values.onsuccess = () => {
      result[store.name] = values.result.map((value, i) => [keys.result[i], value]);
    };
  });
  const writeDatabase = (db, name, data) => transaction(db, name, 'readwrite', store => {
    store.clear();
    for (const [key, value] of data[store.name]) {
      if (store.keyPath === null) store.add(value, key);
      else store.add(value);
    }
  });

  function equal(a, b) {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v,i) => equal(v, b[i]));
    return object(a) && sameKeys(b, a) && Object.keys(a).every(k => equal(a[k], b[k]));
  }
  // Read only the inputs to libraryView. Unrelated preference changes and
  // Reader sync jobs must not restart a content export.
  async function captureContent({ storage, luna, reader }) {
    const [local, library, history] = await Promise.all([
      storage.local.get('summariesQueue'),
      readDatabase(luna, 'luna'),
      readDatabase(reader, 'reader', ['items','summaries'])
    ]);
    return { local, luna:library, reader:history };
  }

  async function capture({ storage, luna, reader, version }, withTokens = true) {
    // The two databases and Chrome storage can't share a transaction. Detect
    // settings or queue writes crossing the database snapshots and retry.
    for (let attempt = 0; attempt < 3; attempt++) {
      const settings = () => Promise.all([storage.local.get(null), storage.sync.get(null)]);
      const [local, sync] = await settings();
      const [library, history] = await Promise.all([readDatabase(luna, 'luna'), readDatabase(reader, 'reader')]);
      if (!equal([local, sync], await settings())) continue;
      if (!withTokens) for (const key of credentials) delete local[key];
      return validate({ createdAt: Date.now(), version, withTokens, local, sync, luna: library, reader: history });
    }
    throw fail('busy');
  }

  async function replaceSettings(area, target) {
    const current = await area.get(null);
    const remove = Object.keys(current).filter(key => !Object.hasOwn(target, key));
    const changed = Object.entries(target).filter(([key, value]) => !equal(value, current[key]));
    if (remove.length) await area.remove(remove);
    if (changed.length) await area.set(Object.fromEntries(changed));
  }

  // Chrome counts the bytes in each key and the JSON form of its value.
  // Check the destination's own limits before touching either database.
  function checkQuota(area, values) {
    const encode = new TextEncoder();
    let total = 0;
    if (Object.keys(values).length > area.MAX_ITEMS) throw fail('quota');
    for (const [key, value] of Object.entries(values)) {
      const size = encode.encode(key).length + encode.encode(JSON.stringify(value)).length;
      total += size;
      if (size > area.QUOTA_BYTES_PER_ITEM || total > area.QUOTA_BYTES) throw fail('quota');
    }
  }

  async function restore(profile, data) {
    validate(data);
    checkQuota(profile.storage.local, data.local);
    checkQuota(profile.storage.sync, data.sync);
    const before = await capture(profile);
    const touched = [];
    const write = (key, source) => schema[key] ? writeDatabase(profile[key], key, source[key])
      : replaceSettings(profile.storage[key], source[key]);
    const verify = async expected => {
      const actual = await capture(profile);
      for (const key of ['local', 'sync', 'reader', 'luna']) {
        if (!equal(actual[key], expected[key])) throw fail('verification');
      }
    };
    try {
      for (const key of ['reader','luna']) {
        if (equal(data[key], before[key])) continue;
        await write(key, data);
        touched.push(key);
      }
      // A single sync write can also change local preferences in an open
      // YouTube tab. Always re-read local settings afterward, even if they
      // already matched the backup before we started.
      touched.push('sync','local');
      await write('sync', data);
      await write('local', data);
      await verify(data);
    } catch {
      // A failed IndexedDB transaction rolls back as a unit. A failure in
      // another area must also restore each previously committed transaction.
      for (const key of touched) {
        try { await write(key, before); } catch { /* Still recover the other areas and check all of them below. */ }
      }
      try { await verify(before); } catch { throw fail('rollback'); }
      throw fail('reverted');
    }
  }

  // IndexedDB keeps explicitly undefined fields (e.g. a cleared resume
  // position). Escape the prefix in literal text so no user string is special.
  function encodeValue(key, value) {
    if (value === undefined) return '\0u';
    if (typeof value === 'string' && value.startsWith('\0')) return '\0' + value;
    if (typeof value === 'number') {
      if (Object.is(value, -0)) return '\0-0';
      if (!Number.isFinite(value)) return '\0' + value;
    }
    if (object(this[key]) && Object.getPrototypeOf(this[key]) !== Object.prototype) throw fail('schema');
    return value;
  }
  function decodeValue(value) {
    if (typeof value === 'string' && value.startsWith('\0')) {
      if (value.startsWith('\0\0')) return value.slice(1);
      if (value === '\0u') return undefined;
      check(['\0-0','\0NaN','\0Infinity','\0-Infinity'].includes(value));
      return Number(value.slice(1));
    }
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) value[key] = decodeValue(value[key]);
    }
    return value;
  }

  // One line per record avoids building a single giant string of every
  // transcript. The first line fixes the order and expected length of all stores.
  function* lines(data) {
    const { createdAt, version, withTokens, local, sync, web } = data;
    const sizes = {};
    for (const name of Object.keys(schema)) {
      sizes[name] = Object.fromEntries(Object.entries(data[name]).map(([key, entries]) => [key, entries.length]));
    }
    yield JSON.stringify({ createdAt, version, withTokens, local, sync, web, sizes }) + '\n';
    for (const [name, {stores}] of Object.entries(schema)) {
      for (const key of Object.keys(stores)) {
        for (const entry of data[name][key]) yield JSON.stringify(entry, encodeValue) + '\n';
      }
    }
  }

  async function* readLines(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
      .pipeThrough(new TextDecoderStream('utf-8', {fatal:true}));
    let tail = '';
    for await (const chunk of stream) {
      const parts = chunk.split('\n');
      parts[0] = tail + parts[0];
      tail = parts.pop();
      for (const line of parts) yield JSON.parse(line);
    }
    check(!tail);
  }
  async function unpack(bytes) {
    const records = readLines(bytes);
    const {value:data} = await records.next();
    check(object(data) && sameKeys(data.sizes, schema));
    for (const [name, {stores}] of Object.entries(schema)) {
      check(sameKeys(data.sizes[name], stores));
      data[name] = {};
      for (const key of Object.keys(stores)) {
        const count = data.sizes[name][key];
        check(Number.isSafeInteger(count) && count >= 0);
        const entries = data[name][key] = [];
        for (let n = 0; n < count; n++) {
          const next = await records.next();
          check(!next.done);
          entries.push(decodeValue(next.value));
        }
      }
    }
    check((await records.next()).done);
    delete data.sizes;
    return validate(data);
  }

  // Format 1: signature, version byte, 16-byte salt, 12-byte nonce, then the
  // authenticated gzip payload. The passphrase and key never enter storage.
  const signature = new TextEncoder().encode('MVS-BACKUP');
  const headerSize = signature.length + 1 + 16 + 12;
  async function cipher(password, header) {
    const secret = new TextEncoder().encode(password);
    const material = await crypto.subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({
      name:'PBKDF2', hash:'SHA-256', iterations:600000, salt:header.slice(-28,-12)
    }, material, {name:'AES-GCM', length:256}, false, ['encrypt','decrypt']);
    return {key, params:{name:'AES-GCM', iv:header.slice(-12), additionalData:header}};
  }
  async function encrypt(data, password) {
    validate(data);
    if (typeof password !== 'string' || password.trim().length < 12) throw fail('password');
    const header = crypto.getRandomValues(new Uint8Array(headerSize));
    header.set(signature);
    header[signature.length] = 1;
    const {key, params} = await cipher(password, header);
    const records = lines(data);
    const stream = new ReadableStream({
      pull(controller) {
        const {value, done} = records.next();
        if (done) controller.close();
        else controller.enqueue(value);
      }
    });
    const compressed = await new Response(stream.pipeThrough(new TextEncoderStream())
      .pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    const encrypted = await crypto.subtle.encrypt(params, key, compressed);
    return new Blob([header, encrypted], {type:'application/octet-stream'});
  }
  async function decrypt(file, password) {
    check(file instanceof Blob && file.size > headerSize + 16 && typeof password === 'string');
    const header = new Uint8Array(await file.slice(0, headerSize).arrayBuffer());
    check(signature.every((byte,i) => header[i] === byte));
    if (header[signature.length] !== 1) throw fail('version');
    const {key, params} = await cipher(password, header);
    const content = await file.slice(headerSize).arrayBuffer();
    const bytes = await crypto.subtle.decrypt(params, key, content).catch(() => { throw fail('unlock'); });
    try { return await unpack(bytes); } catch { throw fail('invalid_backup'); }
  }
  function describe(data) {
    return {
      version:data.version, createdAt:data.createdAt, withTokens:data.withTokens,
      videos:data.luna.videos.length, visits:data.luna.history.length, saves:data.reader.items.length,
      transcripts:data.luna.library.filter(([key]) => key.startsWith('transcript:')).length,
      notes:data.luna.library.filter(([key]) => key.startsWith('scratchpad:')).length,
      chats:data.luna.library.filter(([key]) => key.startsWith('chat:')).length,
      connections:Boolean(data.local.readerToken || data.local.raindropToken || data.local.recentSavesCloud?.token),
      paired:Boolean(data.local.recentSavesCloud?.token),
      ...(data.web?.keys ? {webConnections:true} : {}),
      pendingChanges:Object.values(data.local.readerDeleteQueue || {}).filter(job => job?.state !== 'failed' && job?.kind !== 'refresh').length,
      queued:data.luna.videos.filter(([,row]) => row.status === 'queued').length
    };
  }
  const api = { capture, captureContent, restore, encrypt, decrypt, describe, schema, webKeys, validate, encodeValue, decodeValue, equal };
  if (typeof module !== 'undefined') module.exports = api;
  globalThis.MVSBackup = api;
})();
