/* Where goals are kept. Hosted as a Claude artifact: the page's shared database, live for everyone
   who can open it. Anywhere else: this browser's localStorage. Both hold one record per goal
   and one per family member, in two collections: 'goals' and 'people'. */
globalThis.createStore = function ({ onData, onStatus, onError }) {
  const { merge, normalize, normalizePerson } = Logic, KEY = 'goals-2027';
  let raw = { goals: {}, people: {} };
  let fresh = !globalThis.claude?.use; // false until the server, not a cached copy, has answered
  const emit = () => onData({
    fresh,
    goals: Object.entries(raw.goals).map(([id, g]) => normalize(id, g)),
    people: Object.entries(raw.people).map(([id, p]) => normalizePerson(id, p)).sort((a, b) => a.order - b.order),
  });

  if (!globalThis.claude?.use) {
    const load = () => { raw = { goals: {}, people: {}, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; };
    const save = change => {
      try { load(); change(); localStorage.setItem(KEY, JSON.stringify(raw)); }
      catch { onError('This browser would not save that. Check that site storage is allowed.'); }
      emit();
    };
    try { load(); onStatus('Saved in this browser only'); } catch { onStatus('Saved goals could not be read'); }
    emit();
    addEventListener('storage', e => { if (e.key === KEY) { try { load(); emit(); } catch { /* keep what is on screen */ } } });
    return {
      put: (kind, id, data) => save(() => { raw[kind][id] = data; }),
      patch: (kind, id, p) => save(() => { if (raw[kind][id]) raw[kind][id] = merge(raw[kind][id], p); }),
      remove: (kind, id) => save(() => { delete raw[kind][id]; }),
    };
  }

  onStatus('Loading goals…');
  const slow = setTimeout(() => onStatus('Shared goals can’t be reached yet'), 10000);
  const ready = claude.use('db').catch(() => null).then(db => {
    if (!db) { clearTimeout(slow); onStatus('Sign in to Claude to see and save goals'); return null; }
    const answered = new Set();
    for (const kind of ['people', 'goals']) {
      db.collection(kind).onSnapshot(snap => {
        raw[kind] = Object.fromEntries(snap.docs.map(d => [d.id, d.data()]));
        if (!snap.metadata.fromCache) answered.add(kind);
        fresh = answered.size === 2;
        if (fresh) { clearTimeout(slow); onStatus('Shared with everyone who can open this page'); }
        if (fresh || snap.docs.length) emit();
      }, () => { clearTimeout(slow); onStatus('Connection lost. Reload to keep going'); });
    }
    return db;
  });
  const queues = {}; // one write at a time per record
  const write = (path, run) => {
    queues[path] = (queues[path] || Promise.resolve()).then(async () => {
      const db = await ready;
      if (!db) throw { code: 'unavailable' };
      const doc = db.doc(path);
      try { await run(doc); } catch (e) {
        if (e?.code !== 'unavailable') throw e;
        await new Promise(r => setTimeout(r, 500 + Math.random() * 1000));
        await run(doc);
      }
    }).catch(e => onError(e?.code === 'invalid_argument' ? 'Not saved. You may only have view access, or the goal was deleted.'
      : e?.code === 'quota_exceeded' ? 'Not saved. Storage is full, so delete some goals first.' : 'Not saved. Please try again.'));
  };
  return {
    db: ready,
    put: (kind, id, data) => write(`${kind}/${id}`, d => d.set(data)),
    patch: (kind, id, p) => write(`${kind}/${id}`, d => d.update(p)),
    remove: (kind, id) => write(`${kind}/${id}`, d => d.delete()),
  };
};
