/* One-way sync from goals to a Google Calendar, through the viewer's own Google Calendar connector.
   `state.events` remembers which calendar event belongs to which goal item:
     { [key]: { id, ref, sig, date } }   id is null between "about to create" and "created".
   Each event carries its ref in the description. If a create is cut off, the next run looks the ref up
   instead of creating a second event. No DOM here, so it is tested with a fake calendar. */
(function (root) {
  const L = typeof module !== 'undefined' ? require('./logic.js') : root.Logic;

  function hash(s) { let h = 5381; for (const c of s) h = ((h * 33) ^ c.codePointAt(0)) >>> 0; return h.toString(36); }
  const refOf = e => `goals2027.${e.key}.${hash(e.date + e.rule)}`; // a new date or rule is a new event
  const sigOf = e => hash(JSON.stringify([e.summary, e.note, e.date, e.rule, ...(e.time ? [e.time] : [])]));

  const halfHourOn = e => { const d = new Date(`${e.date}T${e.time}:00Z`); d.setUTCMinutes(d.getUTCMinutes() + 30); return d.toISOString().slice(0, 19); };

  function plan(events, known = {}) {
    const wanted = new Map(events.map(e => [e.key, { ...e, ref: refOf(e), sig: sigOf(e) }])), out = { remove: [], create: [], update: [] };
    for (const [key, k] of Object.entries(known)) if (k && wanted.get(key)?.ref !== k.ref) out.remove.push({ key, ...k });
    for (const e of wanted.values()) {
      const k = known[e.key];
      if (!k || k.ref !== e.ref) out.create.push(e);
      else if (!k.id) out.create.push({ ...e, check: true });
      else if (k.sig !== e.sig) out.update.push({ ...e, id: k.id });
    }
    return out;
  }
  const size = p => p.remove.length + p.create.length + p.update.length;

  /* call(tool, input) resolves to the tool's payload; save(patch) merges into the stored events. */
  async function run({ events, known, calendarId, call, save, beat = async () => {} }) {
    const p = plan(events, known), midnight = d => d + 'T00:00:00';
    const body = e => ({
      calendarId, summary: e.summary, description: `${e.note ? e.note + '\n\n' : ''}From Family goals 2027\n${e.ref}`,
      ...(e.time ? { startTime: `${e.date}T${e.time}:00`, endTime: halfHourOn(e), overrideReminders: [{ method: 'popup', minutes: 0 }] }
        : { startTime: midnight(e.date), endTime: midnight(L.addDays(e.date, 1)), allDay: true }),
      availability: 'AVAILABILITY_FREE', notificationLevel: 'NONE',
    });
    async function find(ref, date) {
      let pageToken;
      do {
        const r = await call('list_events', { calendarId, startTime: midnight(date), endTime: midnight(L.addDays(date, 1)), pageSize: 250, ...(pageToken ? { pageToken } : {}) });
        if (!r || typeof r !== 'object') throw { code: 'upstream_error' };
        const hit = (r.events || []).find(x => x.description?.split(/\s|<[^>]*>/).includes(ref));
        if (hit) return hit.recurringEventId || hit.id;
        pageToken = r.nextPageToken;
      } while (pageToken);
      return null;
    }
    const saved = {};
    try {
      for (const k of p.remove) {
        await beat();
        const id = k.id || await find(k.ref, k.date);
        if (id) {
          try { await call('delete_event', { calendarId, eventId: id, notificationLevel: 'NONE' }); }
          catch (e) { if (e?.code !== 'tool_error' || await find(k.ref, k.date)) throw e; } // already deleted by hand
        }
        saved[k.key] = null;
      }
      if (p.create.some(e => !e.check)) {
        for (const e of p.create) saved[e.key] = { id: null, ref: e.ref, sig: e.sig, date: e.date };
        await save({ ...saved });
      }
      const create = async e => {
        const made = await call('create_event', { ...body(e), ...(e.rule ? { recurrenceData: [e.rule] } : {}) });
        const id = made?.id || made?.event?.id || await find(e.ref, e.date);
        if (!id) throw { code: 'upstream_error' };
        return id;
      };
      for (const e of p.create) {
        await beat();
        const found = e.check ? await find(e.ref, e.date) : null;
        if (found) await call('update_event', { ...body(e), eventId: found });
        saved[e.key] = { id: found || await create(e), ref: e.ref, sig: e.sig, date: e.date };
      }
      for (const e of p.update) {
        await beat();
        let id = e.id;
        try { await call('update_event', { ...body(e), eventId: id }); }
        catch (err) { if (err?.code !== 'tool_error' || await find(e.ref, e.date)) throw err; id = await create(e); }
        saved[e.key] = { id, ref: e.ref, sig: e.sig, date: e.date };
      }
    } finally {
      if (Object.keys(saved).length) await save(saved);
    }
    return size(p);
  }

  const api = { plan, size, run };
  if (typeof module !== 'undefined') module.exports = api; else root.Sync = api;
})(globalThis);
