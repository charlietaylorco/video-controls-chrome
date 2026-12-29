/* Trusted extension-page bridge. No token or note text is returned to Watch list. */
(() => {
  const create = ({ store, reader, storage = globalThis.chrome?.storage?.local, alarms = globalThis.chrome?.alarms, now = Date.now, uuid = () => crypto.randomUUID() }) => {
    const C = globalThis.MVSReaderCore, W = globalThis.MVSReaderWatchCore;
    const tickets = new Map(), refreshing = new Map(), pages = new Map();
    let pageSequence = 0;
    const error = code => Object.assign(new Error(code), { code });
    const target = async message => {
      const url = C.canonical(message.videoUrl);
      if (!url || url !== message.videoUrl) throw error('invalid_request');
      const row = await store.get(url);
      if (!row || row.status === 'deleted') throw error('not_found');
      if (!C.validId(row.readerId)) throw error('unlinked');
      if (message.id && row.readerId !== message.id) throw error('document_changed');
      const entry = (await jobs())[url];
      if (entry && entry.id === row.readerId && entry.state !== 'failed') {
        if (entry.kind === 'refresh' && message.type === 'watch-list-refresh') return { ...row, queuedRefresh: entry };
        throw error('invalid_confirmation');
      }
      return row;
    };
    const refresh = async (message, context) => {
      const row = await target(message), key = row.videoUrl + ':' + row.readerId;
      if (row.queuedRefresh) return { ok: true, queued: true, retryAt: row.queuedRefresh.retryAt };
      if (refreshing.has(key)) return refreshing.get(key);
      const work = (async () => {
        const owner = await account();
        const result = await reader.handle({ type: 'reader-watch-get', pageUrl: row.videoUrl, id: row.readerId, fresh: true }, context);
        if (result.code === 'rate_limited') {
          const retryAt = Math.max(now() + 1000, result.retryAt || 0);
          return change(queue => {
            const existing = queue[row.videoUrl];
            if (existing && existing.state !== 'failed') {
              if (existing.kind !== 'refresh' || existing.id !== row.readerId) throw error('document_changed');
              return { ok: true, queued: true, retryAt: existing.retryAt };
            }
            queue[row.videoUrl] = { kind: 'refresh', key: uuid(), account: owner, videoUrl: row.videoUrl,
              id: row.readerId, title: row.title, savedAt: row.savedAt, checkedAt: row.checkedAt, state: 'waiting', retryAt };
            return { ok: true, queued: true, retryAt };
          });
        }
        if (!result.ok) return { ok: false, code: result.code, retryAt: result.retryAt, rateLimitSource: result.rateLimitSource };
        if (!result.document && result.summaryState === 'pending') return { ok: true, summaryState: 'pending' };
        const current = await store.get(row.videoUrl);
        if (current?.readerId !== row.readerId) throw error('document_changed');
        if (!await store.verify(row.videoUrl, result.document)) throw error('document_changed');
        const failed = (await jobs())[row.videoUrl];
        if (failed?.state === 'failed' && failed.id === row.readerId) {
          await change(queue => {
            if (queue[row.videoUrl]?.state === 'failed' && queue[row.videoUrl].id === row.readerId) delete queue[row.videoUrl];
          });
        }
        return { ok: true };
      })();
      refreshing.set(key, work); try { return await work; } finally { refreshing.delete(key); }
    };
    // Keep the original storage key and alarm so upgrades retain pending deletions.
    const alarm = 'reader-delete-queue';
    const read = defaults => new Promise((resolve, reject) => storage.get(defaults, data =>
      globalThis.chrome?.runtime?.lastError ? reject(error('watch_storage_error')) : resolve(data)));
    const jobs = async () => (await read({ readerDeleteQueue: {} })).readerDeleteQueue;
    const account = async () => {
      const { readerToken } = await read({ readerToken: '' });
      if (!readerToken) throw error('missing_token');
      return C.fingerprint(readerToken);
    };
    let lock = Promise.resolve(), timer, draining = false;
    const arm = queue => {
      globalThis.clearTimeout?.(timer);
      const next = Math.min(...Object.values(queue).filter(job => job.state !== 'failed').map(job => job.retryAt));
      if (!Number.isFinite(next)) { alarms?.clear(alarm); return; }
      const when = Math.max(now() + 250, next);
      alarms?.create(alarm, { when });
      timer = globalThis.setTimeout?.(() => void resume(), when - now());
    };
    // Only serialize local transitions. Other queued cards remain cancellable during HTTP.
    const change = fn => {
      const work = lock.then(async () => {
        const queue = { ...await jobs() };
        const value = fn(queue);
        await new Promise((resolve, reject) => storage.set({ readerDeleteQueue: queue }, () =>
          globalThis.chrome?.runtime?.lastError ? reject(error('watch_storage_error')) : resolve()));
        arm(queue);
        return value;
      });
      lock = work.catch(() => {});
      return work;
    };
    const active = new Set();
    const processJob = async (job, backlog, context = {}) => {
      const { videoUrl, id, key } = job;
      active.add(key);
      let result;
      try {
        const isCurrent = async () => {
          const row = await store.get(videoUrl);
          return row && (row.status === 'saved' || job.kind === 'refresh' && row.status === 'missing') && row.readerId === id && row.savedAt === job.savedAt &&
            (await jobs())[videoUrl]?.key === key && await account() === job.account && await (context.isCurrent?.() ?? true);
        };
        if (!await isCurrent()) throw error('document_changed');
        if (job.kind === 'refresh') {
          // Another surface or the automatic summary schedule may have refreshed it already.
          const row = await store.get(videoUrl);
          if (row?.checkedAt > job.checkedAt && row.status === 'saved') result = { ok: true };
          else {
            result = await reader.handle({ type: 'reader-watch-get', pageUrl: videoUrl, id, fresh: true }, { ...context, isCurrent });
            if (result.summaryState === 'pending' && result.code !== 'rate_limited') {
              result = { code: 'summary_pending', retryAt: result.nextSummaryAt };
            } else if (result.ok && (!result.document || !await store.verify(videoUrl, result.document))) throw error('document_changed');
          }
        } else if (job.kind === 'move') {
          result = await reader.handle({ type: 'reader-watch-move', pageUrl: videoUrl, id, location: job.location,
            baseLocation: job.baseLocation, markWatched: job.markWatched, checkOnly: job.checkOnly, backlog }, { ...context, isCurrent });
          if (result.document && !await store.verify(videoUrl, result.document)) throw error('document_changed');
        } else {
          result = await reader.handle({ type: 'reader-watch-delete', pageUrl: videoUrl, id, confirmed: true,
            version: job.version, baseline: job.baseline, checkOnly: job.checkOnly, deleteStatus: job.deleteStatus, backlog }, { ...context, isCurrent });
          if (result.code === 'delete_target_missing') await store.mark(videoUrl, id, 'missing');
          if (result.code === 'delete_conflict' && result.document) await store.verify(videoUrl, result.document);
          if (result.ok) {
            if (result.id !== id || result.targetUrl !== videoUrl || result.verifiedAbsent !== true ||
                (!job.checkOnly && (result.deleted !== true || result.deleteStatus !== 204)))
              throw error('delete_unverified');
            await store.mark(videoUrl, id, 'deleted');
          }
        }
      } catch (e) { result = { ok: false, code: e.code || 'watch_storage_error' }; }
      return change(queue => {
        if (queue[videoUrl]?.key !== key) throw error('document_changed');
        const uncertain = !job.checkOnly && ['delete_uncertain', 'location_uncertain', 'archive_watched_uncertain'].includes(result.code);
        if (result.code === 'rate_limited' || result.code === 'summary_pending' || uncertain) {
          const retryAt = Math.max(now() + 1000, result.retryAt || 0);
          const checkOnly = job.checkOnly || uncertain;
          queue[videoUrl] = { ...job, state: checkOnly ? 'checking' : 'waiting', checkOnly, retryAt };
          if (result.deleteStatus === 204) queue[videoUrl].deleteStatus = 204;
          return { ok: true, queued: true, checkOnly, retryAt };
        }
        if (result.ok || !backlog || result.code === 'delete_target_missing') delete queue[videoUrl];
        else queue[videoUrl] = { id, state: 'failed', code: result.code };
        return { ok: result.ok, code: result.code };
      }).finally(() => active.delete(key));
    };
    const submit = async (intent, context) => {
      const job = await change(queue => {
        const existing = queue[intent.videoUrl];
        if (existing && existing.id === intent.id && existing.state !== 'failed') throw error('invalid_confirmation');
        return queue[intent.videoUrl] = { ...intent, state: 'running', retryAt: now() + 60000 };
      });
      return processJob(job, false, context);
    };
    const resume = async () => {
      if (draining) return;
      draining = true;
      try {
        const queue = await jobs();
        const due = Object.values(queue).filter(job => job.state !== 'failed' && !active.has(job.key) &&
          (job.retryAt <= now() || job.state === 'running')).sort((a, b) => Number(a.kind === 'refresh') - Number(b.kind === 'refresh') || a.retryAt - b.retryAt)[0];
        if (!due) { arm(queue); return; }
        const job = await change(current => {
          const entry = current[due.videoUrl];
          if (entry?.key !== due.key || entry.state !== due.state || entry.retryAt !== due.retryAt || active.has(due.key)) return null;
          // A worker interrupted during a mutation can only reconcile, never replay it.
          return current[due.videoUrl] = { ...entry, checkOnly: entry.kind !== 'refresh' && (entry.checkOnly || entry.state === 'running'),
            state: 'running', retryAt: now() + 60000 };
        });
        if (job) await processJob(job, true);
      } catch { alarms?.create(alarm, { when: now() + 60000 }); }
      finally { draining = false; }
    };
    const handle = async (message, context = {}) => {
      try {
        if (message.type === 'watch-list-page') {
          const key = context.scope ?? Symbol(), sequence = ++pageSequence;
          pages.delete(key); pages.set(key, sequence);
          const isCurrent = () => pages.get(key) === sequence;
          try {
            const result = await store.page({ filter: message.filter, cursor: message.cursor, query: message.query, channel: message.channel, tag: message.tag, isCurrent });
            const summaries = await reader.summaryStates?.() || {};
            const queue = await jobs();
            for (const item of result.items || []) {
              const entry = queue[item.videoUrl];
              if (entry && entry.id === item.readerId) item.queuedAction = { kind: entry.kind, location: entry.location, markWatched: entry.markWatched, state: entry.state, retryAt: entry.retryAt, code: entry.code };
              const job = summaries[item.videoUrl];
              if (job && (!job.id || job.id === item.readerId) && item.status === 'saved') item.summaryJob = job;
            }
            // The notice spans all filters and pages. Keep internal fingerprints private.
            const actionQueue = Object.values(queue).filter(entry => entry.state !== 'failed')
              .map(({ videoUrl, id, title, state, retryAt, location, markWatched, kind }) => ({ videoUrl, id, title, state, retryAt, location, markWatched, kind }));
            return result.stale || !isCurrent() ? { ok: false, code: 'stale_search' } : { ok: true, ...result, actionQueue };
          } finally { if (isCurrent()) pages.delete(key); }
        }
        if (message.type === 'watch-list-refresh') return await refresh(message, context);
        if (message.type === 'watch-list-mark-watched') {
          const row = await target(message);
          const result = await reader.handle({ type: 'reader-watch-mark-watched', pageUrl: row.videoUrl, id: row.readerId }, context);
          if (result.document && !await store.verify(row.videoUrl, result.document)) throw error('document_changed');
          return { ok: result.ok, code: result.code, retryAt: result.retryAt, rateLimitSource: result.rateLimitSource };
        }
        if (message.type === 'watch-list-move') {
          const markWatched = message.markWatched === true;
          if (markWatched && !C.validId(message.id)) throw error('invalid_request');
          const row = await target(message);
          if (!Object.hasOwn(C.locations, message.location) || typeof message.baseLocation !== 'string' ||
            (markWatched && message.location !== 'archive')) throw error('invalid_location');
          return await submit({ kind: 'move', key: uuid(), account: await account(), videoUrl: row.videoUrl,
            id: row.readerId, title: row.title, savedAt: row.savedAt, location: message.location,
            baseLocation: message.baseLocation, markWatched }, context);
        }
        if (message.type === 'watch-list-undo-delete') {
          return await change(queue => {
            const entry = queue[message.videoUrl];
            if (entry?.state !== 'waiting' || entry.id !== message.id) throw error('invalid_confirmation');
            delete queue[message.videoUrl];
            return { ok: true };
          });
        }
        if (message.type === 'watch-list-prepare-delete') {
          const preparedAt = now();
          const row = await target(message);
          const owner = await account();
          let version = row.deleteVersion, title = row.title, baseline;
          if (version) {
            // Older hashes combine notes and timestamp. Keep their exact match,
            // and only allow a timestamp difference when Reader has no notes.
            if (typeof version === 'string') {
              const content = title ? await C.deletionContent({ ...row, id: row.readerId, notes: '' }) : null;
              version = { legacy: version, content, preparedAt };
            } else version = { ...version, preparedAt };
          } else {
            const result = await reader.handle({ type: 'reader-watch-prepare-delete', pageUrl: row.videoUrl, id: row.readerId }, context);
            if (result.ok) {
              version = await C.deletionVersion(result.document);
              title = result.document.title;
            } else if (result.code === 'rate_limited') {
              // Older saves have no notes fingerprint. Check the retained title
              // and last observation against Reader when capacity returns.
              baseline = { title, at: row.checkedAt || now() };
            } else return { ok: false, code: result.code };
          }
          if ((await store.get(row.videoUrl))?.readerId !== row.readerId) throw error('document_changed');
          for (const [key, ticket] of tickets) if (ticket.expires < now()) tickets.delete(key);
          while (tickets.size >= 20) tickets.delete(tickets.keys().next().value);
          const token = uuid();
          const job = { key: token, version, baseline, title, account: owner, videoUrl: row.videoUrl, id: row.readerId, savedAt: row.savedAt };
          tickets.set(token, { job, scope: context.scope, expires: now() + 120000 });
          return { ok: true, token, id: row.readerId, title, videoUrl: row.videoUrl };
        }
        if (message.type === 'watch-list-delete') {
          const ticket = tickets.get(message.token); tickets.delete(message.token);
          if (!ticket || ticket.expires < now() || ticket.scope !== context.scope || message.confirmed !== true) throw error('invalid_confirmation');
          return await submit(ticket.job, context);
        }
        throw error('invalid_request');
      } catch (e) { return { ok: false, code: e.code || 'watch_storage_error' }; }
    };
    return {
      handle, resume,
      get busy() { return draining || active.size > 0 || refreshing.size > 0; },
      pause: () => globalThis.clearTimeout?.(timer),
      reload(jobs) { tickets.clear(); arm(jobs); }
    };
  };
  globalThis.MVSReaderWatchService = { create };
})();
