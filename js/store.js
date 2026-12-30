/* Where goals are kept. Hosted as a Claude artifact: the page's shared database, live for everyone
   who can open it. On a website: the family's Supabase records, for people who signed in and joined.
   Opened as a file: this browser's localStorage. All hold one record per goal
   and one per family member, in two collections: 'goals' and 'people'. */
globalThis.createStore = function ({ onData, onStatus, onError, onGate }) {
  const { merge, normalize, normalizePerson } = Logic, KEY = 'goals-2027';
  let raw = { goals: {}, people: {} };
  const cloud = !globalThis.claude?.use && globalThis.CLOUD && location.protocol.startsWith('http');
  let fresh = !globalThis.claude?.use && !cloud; // false until the server, not a cached copy, has answered
  const emit = () => onData({
    fresh,
    goals: Object.entries(raw.goals).map(([id, g]) => normalize(id, g)),
    people: Object.entries(raw.people).map(([id, p]) => normalizePerson(id, p)).sort((a, b) => a.order - b.order),
  });

  if (cloud) {
    let sb = null, busy = 0, timer = 0;
    const later = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
    const load = async () => {
      if (busy) return; // the last write to finish loads again
      const { data, error } = await sb.from('goals_records').select('kind,id,data');
      if (busy) return;
      if (error) return onStatus('Can’t reach your goals. They will load when the connection is back.');
      raw = { ...raw, goals: {}, people: {} };
      for (const r of data) raw[r.kind][r.id] = r.data;
      fresh = true; onStatus('Shared with your family'); emit();
    };
    const queues = {}; // one write at a time per record
    const write = (kind, id, change, run) => {
      const path = `${kind}/${id}`; change(); emit(); busy++;
      queues[path] = (queues[path] || Promise.resolve()).then(run).then(r => { if (r.error || r.data === false) throw r; })
        .catch(() => onError('Not saved. Check your connection and try again.')).finally(() => { busy--; later(); });
    };
    // Say where this person stands: signed out, signed in without a family, or in.
    const enter = async code => {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return onGate('out');
      if (code) await sb.rpc('goals_join', { code });
      const { data, error } = await sb.from('goals_members').select('feed,family_id').maybeSingle();
      if (error) return onStatus('Can’t reach your goals. Reload to try again.');
      if (!data) return onGate('outside');
      raw.member = data; onGate('in'); onStatus('Loading goals…'); await load();
      sb.channel('goals').on('postgres_changes', { event: '*', schema: 'public', table: 'goals_records' }, later).subscribe();
      addEventListener('online', later);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) later(); });
    };
    const started = new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = 'vendor/supabase.js'; s.onload = ok; s.onerror = no; document.head.append(s);
    }).then(() => { sb = supabase.createClient(CLOUD.url, CLOUD.key, { auth: { detectSessionInUrl: false, flowType: 'pkce' } }); });
    started.catch(() => onStatus('The page did not load fully. Reload to try again.'));
    return {
      enter: async code => { await started; return enter(code); },
      signIn: async (email, password, isNew) => { await started; return (await sb.auth[isNew ? 'signUp' : 'signInWithPassword']({ email, password })).error; },
      // Google works once it is switched on in Supabase; until then the button stays hidden.
      hasGoogle: async () => (await (await fetch(`${CLOUD.url}/auth/v1/settings`, { headers: { apikey: CLOUD.key } })).json()).external?.google === true,
      google: async () => { await started; return (await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } })).error; },
      finishGoogle: async code => { await started; return (await sb.auth.exchangeCodeForSession(code)).error; },
      signOut: async () => { await sb.auth.signOut({ scope: 'local' }); location.reload(); },
      feed: () => raw.member && `${CLOUD.url}/functions/v1/goals-feed?key=${raw.member.feed}`,
      put: (kind, id, data) => write(kind, id, () => { raw[kind][id] = data; }, () => sb.from('goals_records').upsert({ family_id: raw.member.family_id, kind, id, data })),
      patch: (kind, id, p) => { if (raw[kind][id]) write(kind, id, () => { raw[kind][id] = merge(raw[kind][id], p); }, () => sb.rpc('goals_patch', { k: kind, record: id, patch: p })); },
      remove: (kind, id) => write(kind, id, () => { delete raw[kind][id]; }, () => sb.from('goals_records').delete().match({ kind, id })),
    };
  }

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
