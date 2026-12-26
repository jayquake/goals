const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/logic.js'), S = require('../js/sync.js');

function world() {
  const cal = new Map(); let n = 0, known = {};
  const w = { cal, failAfterCreate: false, log: [], get known() { return known; },
    save: async p => { known = L.merge(known, structuredClone(p)); for (const k in known) if (!known[k]) delete known[k]; },
    call: async (tool, x) => {
      w.log.push(tool);
      if (tool === 'list_events') return { events: [...cal.values()].filter(e => e.startTime === x.startTime).map(e => (e.recurrenceData ? { ...e, id: e.id + '_1', recurringEventId: e.id } : e)) };
      if (tool === 'create_event') { const e = { ...x, id: 'e' + ++n }; cal.set(e.id, e); if (w.failAfterCreate) throw { code: 'server_unavailable' }; return e; }
      if (!cal.has(x.eventId)) throw { code: 'tool_error' };
      if (tool === 'delete_event') cal.delete(x.eventId); else cal.set(x.eventId, { ...cal.get(x.eventId), ...x });
      return {};
    } };
  w.sync = goals => S.run({ events: L.calendarEvents(goals, () => 'Family'), known, calendarId: 'c', call: w.call, save: w.save });
  return w;
}
const goal = (raw, id = 'g1') => L.normalize(id, { title: 'Trip', stage: 'doing', due: '2027-08-15', days: [1], start: '2027-01-01', steps: { a: { text: 'Book', due: '2027-03-01' } }, ...raw });

test('creates once, then does nothing until something changes', async () => {
  const w = world();
  assert.equal(await w.sync([goal()]), 3);
  assert.equal(w.cal.size, 3);
  w.log.length = 0;
  assert.equal(await w.sync([goal()]), 0);
  assert.deepEqual(w.log, []);
});
test('renames in place, moves by replacing, finished steps are marked', async () => {
  const w = world();
  await w.sync([goal()]);
  await w.sync([goal({ title: 'Big trip', due: '2027-09-01', steps: { a: { text: 'Book', due: '2027-03-01', done: '2027-02-01' } } })]);
  const all = [...w.cal.values()];
  assert.equal(all.length, 3);
  assert.ok(all.some(e => e.startTime === '2027-09-01T00:00:00' && e.summary.includes('Big trip')));
  assert.ok(all.some(e => e.summary.startsWith('Done: Book')));
});
test('deleted goals leave the calendar, even if someone removed an event by hand', async () => {
  const w = world();
  await w.sync([goal()]);
  w.cal.delete([...w.cal.keys()][0]);
  await w.sync([]);
  assert.equal(w.cal.size, 0);
  assert.deepEqual(w.known, {});
});
test('a create that was cut off is found again, not duplicated', async () => {
  const w = world();
  w.failAfterCreate = true;
  await assert.rejects(w.sync([goal()]));
  w.failAfterCreate = false;
  await w.sync([goal()]);
  assert.equal(w.cal.size, 3);
  assert.equal(await w.sync([goal()]), 0);
});
test('an event deleted by hand comes back when its goal changes', async () => {
  const w = world();
  await w.sync([goal()]);
  w.cal.clear();
  await w.sync([goal({ title: 'New name' })]);
  assert.ok(w.cal.size >= 2);
});
test('the monthly review is a timed event with a notification, made once', async () => {
  const w = world(), run = () => S.run({ events: [L.reviewEvent], known: w.known, calendarId: 'c', call: w.call, save: w.save });
  await run(); assert.equal(await run(), 0);
  const [e] = w.cal.values();
  assert.deepEqual([e.startTime, e.endTime, e.allDay, e.overrideReminders], ['2027-01-02T10:00:00', '2027-01-02T10:30:00', undefined, [{ method: 'popup', minutes: 0 }]]);
});
test('a late reminder ends the next day', async () => {
  const w = world();
  await w.sync([goal({ days: [], steps: {}, remind: { every: 'month', weekday: 6, time: '23:45', from: '2027-01-01' } })]);
  assert.ok([...w.cal.values()].some(e => e.startTime === '2027-01-02T23:45:00' && e.endTime === '2027-01-03T00:15:00'));
});
