const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/logic.js');
const goal = (raw = {}, id = 'g1') => L.normalize(id, { title: 'Run', stage: 'doing', due: '2027-06-30', ...raw });

test('date maths survives daylight saving and year ends', () => {
  assert.equal(L.addDays('2027-03-13', 2), '2027-03-15');
  assert.equal(L.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(L.weekday('2027-01-01'), 5);
  assert.equal(L.addMonths('2027-12', 1), '2028-01');
});
test('month grid is whole weeks and covers the month', () => {
  for (let m = 1; m <= 12; m++) {
    const month = `2027-${String(m).padStart(2, '0')}`, grid = L.monthGrid(month);
    assert.equal(grid.length % 7, 0);
    assert.equal(L.weekday(grid[0]), 0);
    assert.equal(grid.filter(d => d.startsWith(month)).length, new Date(2027, m, 0).getDate());
  }
});
test('each stage has its entry rule, and going back is free', () => {
  assert.match(L.blocker(goal({ stage: 'idea', due: '' }), 'planned'), /due date/);
  assert.equal(L.blocker(goal({ stage: 'idea' }), 'planned'), '');
  assert.match(L.blocker(goal({ stage: 'planned' }), 'doing'), /step/);
  assert.equal(L.blocker(goal({ stage: 'planned', days: [1] }), 'doing'), '');
  assert.match(L.blocker(goal({ steps: { a: { text: 'x' } } }), 'done'), /last step/);
  assert.equal(L.blocker(goal({ steps: { a: { text: 'x', done: '2027-01-02' } } }), 'done'), '');
  assert.equal(L.blocker(goal({ stage: 'done', due: '' }), 'idea'), '');
});
test('points and camps', () => {
  const g = goal({ stage: 'done', steps: { a: { text: 'x', done: '2027-01-02' }, b: { text: 'y' } }, checkins: { '2027-01-03': true, '2027-01-04': null } });
  assert.equal(L.points([g]), 120);
  assert.equal(L.camp(249).current.name, 'Valley');
  assert.equal(L.camp(250).current.name, 'Treeline');
  assert.equal(L.camp(5000).next, null);
});
test('streak counts weeks and forgives the week in progress', () => {
  const g = goal({ checkins: { '2027-01-05': true, '2027-01-12': true } });
  assert.equal(L.streak([g], '2027-01-13'), 2);
  assert.equal(L.streak([g], '2027-01-18'), 2);
  assert.equal(L.streak([g], '2027-01-25'), 0);
  assert.equal(L.bestStreak([g]), 2);
});
test('sessions follow the rhythm between start and due', () => {
  const g = goal({ days: [1], start: '2027-01-10', due: '2027-01-31' });
  assert.equal(L.hasSession(g, '2027-01-04'), false);
  assert.equal(L.hasSession(g, '2027-01-11'), true);
  assert.equal(L.hasSession(g, '2027-02-01'), false);
});
test('undo patch restores what changed and nothing else', () => {
  const base = { title: 'A', steps: { a: { text: 'x', done: null } } }, patch = { stage: 'done', steps: { a: { done: '2027-01-01' }, b: { text: 'new' } } };
  const undo = L.inverse(base, patch), back = L.merge(L.merge(base, patch), undo);
  assert.equal(back.stage, null);
  assert.deepEqual(back.steps, { a: { text: 'x', done: null }, b: null });
  assert.equal(L.normalize('g', back).steps.length, 1);
});
test('damaged records still load', () => {
  const g = L.normalize('g', { title: 5, stage: 'zzz', due: '2027-02-31', days: 'mon', steps: [], checkins: null });
  assert.deepEqual([g.title, g.stage, g.due, g.days, g.steps, g.checkins], ['Untitled goal', 'idea', '', [], [], []]);
});
test('calendar export: escaping, folding, repeat rule, finished marked', () => {
  const ics = L.toICS(L.calendarEvents([goal({ title: 'Run, walk; é'.repeat(9), days: [3], start: '2027-01-01', steps: { a: { text: 'Shoes', due: '2027-01-08' }, b: { text: 'Old', due: '2027-01-09', done: '2027-01-02' } } }), goal({ stage: 'done', title: 'Finished' }, 'g2')], () => 'Ana'));
  assert.match(ics, /DTSTART;VALUE=DATE:20270106/);
  assert.match(ics, /RRULE:FREQ=WEEKLY;BYDAY=WE;UNTIL=20270630/);
  assert.match(ics, /Run\\, walk\\;/);
  assert.ok(ics.split('\r\n').every(l => Buffer.byteLength(l) <= 75));
  assert.ok(ics.includes('SUMMARY:Done: Old (Ana)') && ics.includes('SUMMARY:Done: Finished (Ana)'));
});
test('percent: steps, rhythm-only goals, and 100 only when finished', () => {
  const steps = Object.fromEntries([0, 1, 2].map(i => [i, { text: 'x', done: i < 2 ? '2027-01-02' : null }]));
  assert.equal(L.percent(goal({ steps })), 66);
  assert.equal(L.percent(goal()), 0);
  assert.equal(L.percent(goal({ days: [1], start: '2027-01-04', due: '2027-01-25', checkins: { '2027-01-04': true } })), 25);
  assert.equal(L.percent(goal({ stage: 'done' })), 100);
});
test('groups average goals, and old couple goals count as family', () => {
  const people = [L.normalizePerson('p1', { name: 'Ana' }), L.normalizePerson('p2', { name: 'Ben' }), L.normalizePerson('p3', { name: 'Cy' })];
  const goals = [goal({ who: 'couple', stage: 'done' }), goal({ who: 'couple' }, 'g2'), goal({ who: 'p3', stage: 'done' }, 'g3'), goal({}, 'g4')];
  const g = L.groups(goals, people);
  assert.deepEqual(g.map(x => [x.name, x.total, x.done, x.percent]), [['Family', 3, 1, 33], ['Ana', 0, 0, 0], ['Ben', 0, 0, 0], ['Cy', 1, 1, 100]]);
});
test('ongoing goals need no due date, never run late, and keep their rhythm all year', () => {
  const g = goal({ stage: 'idea', due: '2027-01-05', ongoing: true, days: [1] });
  assert.equal(g.due, '');
  assert.equal(L.blocker(g, 'doing'), '');
  const on = { ...g, stage: 'doing' };
  assert.equal(L.hasSession(on, '2027-12-27'), true);
  assert.ok(L.upNext([on], '2027-06-01').every(x => x.kind === 'session'));
  assert.match(L.calendarEvents([on], () => 'Ana')[0].rule, /UNTIL=20271231/);
});
test('an idea with weekly days and no due date is on the calendar at once', () => {
  const g = L.normalize('g', { title: 'Exercise', stage: 'idea', due: null, days: [0, 2, 4] });
  assert.equal(g.ongoing, true);
  assert.deepEqual(['2027-01-02', '2027-01-03', '2027-01-05'].map(d => L.itemsOn([g], d).length), [0, 1, 1]);
  assert.equal(L.calendarEvents([g], () => 'Reut')[0].date, '2027-01-03');
});
test('monthly review is the first Saturday of all twelve months', () => {
  const days = []; for (let d = '2026-12-01'; d < '2028-02-01'; d = L.addDays(d, 1)) if (L.isReview(d)) days.push(d);
  assert.equal(days.length, 12);
  assert.deepEqual([days[0], days[1], days[4], days[11]], ['2027-01-02', '2027-02-06', '2027-05-01', '2027-12-04']);
  assert.equal(L.reviewEvent.date, days[0]);
  const ics = L.toICS([L.reviewEvent]);
  assert.match(ics, /DTSTART:20270102T100000\r\nDURATION:PT30M/);
  assert.match(ics, /BEGIN:VALARM/);
});

const remind = (every, more = {}) => goal({ due: null, ongoing: true, remind: { every, weekday: 6, time: '18:30', from: '2027-01-01', ...more } });
const daysOf = g => { const out = []; for (let d = '2026-12-01'; d < '2028-03-01'; d = L.addDays(d, 1)) if (L.hasReminder(g, d)) out.push(d); return out; };
test('reminder frequencies', () => {
  assert.equal(daysOf(remind('day')).length, 365);
  assert.equal(daysOf(remind('week')).length, 52);
  assert.deepEqual(daysOf(remind('fortnight')).slice(0, 3), ['2027-01-02', '2027-01-16', '2027-01-30']);
  assert.deepEqual(daysOf(remind('month')).slice(0, 2), ['2027-01-02', '2027-02-06']);
  assert.deepEqual(daysOf(remind('quarter')), ['2027-01-02', '2027-04-03', '2027-07-03', '2027-10-02']);
  assert.equal(daysOf(remind('month', { from: '2027-01-20' }))[0], '2027-02-06');
  assert.deepEqual(daysOf(goal()), []);
});
test('reminders stop at the due date or when the goal is done', () => {
  assert.equal(daysOf(goal({ due: '2027-03-01', remind: { every: 'month', weekday: 6, from: '2027-01-01' } })).length, 2);
  assert.equal(daysOf({ ...remind('week'), stage: 'done', doneOn: '2027-01-10' }).length, 2);
});
test('calendar rule repeats exactly as often as the app shows', () => {
  for (const every of ['day', 'week', 'fortnight', 'month', 'quarter']) {
    const g = remind(every), e = L.calendarEvents([g], () => 'Ana').find(x => x.key === 'g1_remind');
    assert.equal(e.date, daysOf(g)[0]);
    assert.equal(e.time, '18:30');
    assert.ok(e.rule.endsWith(`COUNT=${daysOf(g).length}`), e.rule);
  }
});
test('a daily reminder takes one line in up next, and damaged ones are ignored', () => {
  assert.equal(L.upNext([remind('day')], '2027-01-05').length, 1);
  assert.equal(goal({ remind: { every: 'constructor' } }).remind, null);
  assert.equal(goal({ remind: { every: 'week', time: '99:99', weekday: 9 } }).remind.time, '10:00');
});

const custom = more => remind('custom', { n: 1, unit: 'week', days: [6], by: 'weekday', nth: 1, dom: 1, ends: 'never', count: 12, ...more });
test('custom repeats: several weekdays, intervals, month dates and last weekdays', () => {
  assert.deepEqual(daysOf(custom({ n: 2, days: [1, 4], from: '2027-01-06' })).slice(0, 4), ['2027-01-07', '2027-01-18', '2027-01-21', '2027-02-01']);
  assert.deepEqual(daysOf(custom({ n: 10, unit: 'day' })).slice(0, 3), ['2027-01-01', '2027-01-11', '2027-01-21']);
  assert.deepEqual(daysOf(custom({ unit: 'month', by: 'date', dom: 31 })).slice(0, 3), ['2027-01-31', '2027-03-31', '2027-05-31']);
  assert.deepEqual(daysOf(custom({ unit: 'month', nth: -1, weekday: 5 })).slice(0, 3), ['2027-01-29', '2027-02-26', '2027-03-26']);
});
test('custom repeats end on a date, after a number of times, or with the goal, whichever is first', () => {
  assert.equal(daysOf(custom({ ends: 'on', until: '2027-01-16' })).length, 3);
  assert.equal(daysOf(custom({ ends: 'after', count: 5 })).length, 5);
  assert.equal(daysOf(goal({ due: '2027-01-10', remind: custom({ ends: 'after', count: 5 }).remind })).length, 2);
});
test('damaged custom repeats fall back to something sensible', () => {
  const r = L.normalizeRemind({ every: 'custom', n: 0, unit: 'eon', days: 'x', nth: 9, ends: 'on', until: 'never', count: -1 });
  assert.deepEqual([r.n, r.unit, r.days, r.nth, r.ends, r.count], [1, 'week', [6], 1, 'never', 12]);
});
