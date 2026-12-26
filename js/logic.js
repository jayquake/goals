/* Goal rules: dates, stages, points, streaks, calendar items and .ics export.
   No DOM and no storage here, so `npm test` can run it in Node. */
(function (root) {
  const STAGES = [
    { id: 'idea', name: 'Idea', rule: 'Anything worth considering' },
    { id: 'planned', name: 'Planned', rule: 'Needs a due date, or is ongoing' },
    { id: 'doing', name: 'In progress', rule: 'Needs a step or a weekly rhythm' },
    { id: 'done', name: 'Done', rule: 'Needs every step ticked' },
  ];
  const AREAS = ['Health', 'Money', 'Career', 'Home', 'Learning', 'People', 'Adventure'];
  const GOAL_POINTS = 100, STEP_POINTS = 15, CHECKIN_POINTS = 5, SUMMIT = 2027;
  const REPEATS = { day: 'Every day', week: 'Every week', fortnight: 'Every two weeks', month: 'Every month', quarter: 'Every three months', custom: 'Custom…' };
  const CAMPS = [
    { at: 0, name: 'Valley' }, { at: 250, name: 'Treeline' }, { at: 600, name: 'Alpine hut' },
    { at: 1050, name: 'Ridge' }, { at: 1550, name: 'High camp' }, { at: SUMMIT, name: 'Summit' },
  ];

  // Dates are 'YYYY-MM-DD' strings. The arithmetic is in UTC so daylight saving never shifts a day.
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const pad = n => String(n).padStart(2, '0');
  const toUTC = d => { const [y, m, day] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, day)); };
  const fromUTC = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const today = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const addDays = (d, n) => { const u = toUTC(d); u.setUTCDate(u.getUTCDate() + n); return fromUTC(u); };
  const weekday = d => toUTC(d).getUTCDay();
  const daysBetween = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
  const weekStart = d => addDays(d, -weekday(d));
  const isDate = d => typeof d === 'string' && DATE.test(d) && fromUTC(toUTC(d)) === d;

  const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

  // Same merge the shared database does: objects merge, everything else replaces.
  function merge(base, patch) {
    const out = { ...base };
    for (const [k, v] of Object.entries(patch)) out[k] = isObject(v) ? merge(isObject(out[k]) ? out[k] : {}, v) : v;
    return out;
  }
  // The patch that puts back what `patch` is about to change.
  function inverse(base, patch) {
    const out = {};
    for (const [k, v] of Object.entries(patch)) {
      const old = base?.[k];
      out[k] = isObject(v) && isObject(old) ? inverse(old, v) : old ?? null;
    }
    return out;
  }

  function normalizeRemind(r) {
    if (!isObject(r) || !Object.hasOwn(REPEATS, r.every)) return null;
    const whole = (v, min, max, other) => (Number.isInteger(v) && v >= min && v <= max ? v : other), date = v => (isDate(v) ? v : '');
    const weekday = whole(r.weekday, 0, 6, 6);
    const base = { every: r.every, weekday, time: /^([01]\d|2[0-3]):[0-5]\d$/.test(r.time) ? r.time : '10:00', from: date(r.from) };
    if (r.every !== 'custom') return base;
    const days = Array.isArray(r.days) ? [...new Set(r.days)].filter(d => whole(d, 0, 6, null) !== null).sort() : [];
    const until = date(r.until), ends = r.ends === 'on' && until ? 'on' : r.ends === 'after' ? 'after' : 'never';
    return { ...base, n: whole(r.n, 1, 99, 1), unit: ['day', 'week', 'month'].includes(r.unit) ? r.unit : 'week', days: days.length ? days : [weekday],
      by: r.by === 'date' ? 'date' : 'weekday', nth: r.nth === -1 ? -1 : whole(r.nth, 1, 4, 1), dom: whole(r.dom, 1, 31, 1), ends, until, count: whole(r.count, 1, 999, 12) };
  }

  // Stored data can come from other people or older versions, so give every field a safe shape.
  function normalize(id, raw) {
    const text = v => (typeof v === 'string' ? v : '');
    const date = v => (isDate(v) ? v : '');
    const steps = Object.entries(isObject(raw.steps) ? raw.steps : {})
      .filter(([, s]) => isObject(s) && text(s.text))
      .map(([sid, s]) => ({ id: sid, text: s.text, due: date(s.due), done: date(s.done), order: Number(s.order) || 0 }))
      .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
    const days = Array.isArray(raw.days) ? [...new Set(raw.days)].filter(d => Number.isInteger(d) && d >= 0 && d < 7).sort() : [];
    // Weekly days without a due date simply keep going, so they are on the calendar straight away.
    const remind = normalizeRemind(raw.remind);
    const ongoing = raw.ongoing === true || (days.length > 0 && !date(raw.due));
    return {
      id, title: text(raw.title) || 'Untitled goal',
      who: raw.who === 'couple' ? 'family' : text(raw.who) || 'family', // 'family' or a person's id; 'couple' is from an older version
      area: AREAS.includes(raw.area) ? raw.area : '',
      stage: STAGES.some(s => s.id === raw.stage) ? raw.stage : 'idea',
      start: date(raw.start), due: ongoing ? '' : date(raw.due), ongoing, doneOn: date(raw.doneOn),
      days, remind,
      checkins: Object.entries(isObject(raw.checkins) ? raw.checkins : {}).filter(([d, on]) => on === true && isDate(d)).map(([d]) => d).sort(),
      steps, created: Number(raw.created) || 0, raw,
    };
  }

  const stageIndex = id => STAGES.findIndex(s => s.id === id);

  // What still blocks a goal from entering `stage`; '' when it may move. Moving back is always allowed.
  function blocker(goal, stage) {
    const to = stageIndex(stage);
    if (to <= stageIndex(goal.stage)) return '';
    if (to >= 1 && !goal.due && !goal.ongoing) return 'Add a due date or choose Ongoing first.';
    if (to >= 2 && !goal.steps.length && !goal.days.length) return 'Add a step or a weekly rhythm first.';
    const open = goal.steps.filter(s => !s.done).length;
    if (to >= 3 && open) return `Tick the last ${open === 1 ? 'step' : open + ' steps'} first.`;
    return '';
  }

  // 0 to 1. Steps decide it; a goal with only a weekly rhythm counts check-ins against planned days.
  function progress(g) {
    if (g.stage === 'done') return 1;
    if (g.steps.length) return g.steps.filter(s => s.done).length / g.steps.length;
    if (!g.days.length) return 0;
    let planned = 0;
    for (let d = rhythmStart(g), end = g.due || '2027-12-31'; d <= end; d = addDays(d, 1)) if (g.days.includes(weekday(d))) planned++;
    return planned ? Math.min(1, g.checkins.length / planned) : 0;
  }
  // Whole percent, rounded down so 100% only ever means finished.
  const percent = g => Math.floor(progress(g) * 100 + 1e-9);

  function normalizePerson(id, raw) {
    return { id, name: (typeof raw.name === 'string' && raw.name.trim()) || 'No name', order: Number(raw.order) || 0 };
  }
  // The family, then each person, with the average progress of their goals.
  function groups(goals, people) {
    return [
      { id: 'family', name: 'Family' },
      ...people.map(p => ({ id: p.id, name: p.name })),
    ].map(x => {
      const own = goals.filter(g => g.who === x.id);
      return { ...x, total: own.length, done: own.filter(g => g.stage === 'done').length,
        percent: own.length ? Math.floor(own.reduce((n, g) => n + progress(g), 0) / own.length * 100 + 1e-9) : 0 };
    });
  }

  // Points come from what is ticked now, so undoing something always takes its points back.
  const points = goals => goals.reduce((sum, g) => sum
    + g.steps.filter(s => s.done).length * STEP_POINTS
    + g.checkins.length * CHECKIN_POINTS
    + (g.stage === 'done' ? GOAL_POINTS : 0), 0);

  function camp(total) {
    const i = CAMPS.findLastIndex(c => total >= c.at);
    return { current: CAMPS[i], next: CAMPS[i + 1] || null, index: i };
  }

  const activity = goals => goals.flatMap(g => [...g.checkins, ...g.steps.map(s => s.done), g.stage === 'done' ? g.doneOn : '']).filter(Boolean);

  // Weeks in a row with at least one tick. A quiet current week does not break it until the week is over.
  function streak(goals, now) {
    const weeks = new Set(activity(goals).filter(d => d <= now).map(weekStart));
    let w = weekStart(now), n = 0;
    if (!weeks.has(w)) w = addDays(w, -7);
    while (weeks.has(w)) { n++; w = addDays(w, -7); }
    return n;
  }
  function bestStreak(goals) {
    const weeks = [...new Set(activity(goals).map(weekStart))].sort();
    let best = 0, run = 0;
    weeks.forEach((w, i) => { run = i && addDays(weeks[i - 1], 7) === w ? run + 1 : 1; best = Math.max(best, run); });
    return best;
  }

  function badges(goals) {
    const done = goals.filter(g => g.stage === 'done');
    const best = bestStreak(goals);
    return [
      { name: 'First step', need: 1, have: goals.flatMap(g => g.steps).filter(s => s.done).length, unit: 'step ticked' },
      { name: 'Goal getter', need: 1, have: done.length, unit: 'goal done' },
      { name: 'Four in a row', need: 4, have: best, unit: 'weeks in a row' },
      { name: 'Quarter streak', need: 13, have: best, unit: 'weeks in a row' },
      { name: 'Regular', need: 50, have: goals.reduce((n, g) => n + g.checkins.length, 0), unit: 'check-ins' },
      { name: 'Better together', need: 3, have: done.filter(g => g.who === 'family').length, unit: 'family goals done' },
    ].map(b => ({ ...b, have: Math.min(b.have, b.need), earned: b.have >= b.need }));
  }

  const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const rhythmStart = g => g.start || '2027-01-01';
  function hasSession(g, d) {
    if (g.checkins.includes(d)) return true;
    if (!g.days.includes(weekday(d)) || d < rhythmStart(g)) return false;
    return d <= (g.stage === 'done' ? g.doneOn : g.due || '2027-12-31');
  }

  /* A goal's own reminder. The quick choices and the custom one all become the same repeat rule:
     every `n` days, weeks (on `days`) or months (on date `dom`, or on the `nth` weekday, -1 for the last). */
  function repeatOf(r) {
    if (r.every === 'custom') return r;
    const w = { days: [r.weekday], by: 'weekday', nth: 1, weekday: r.weekday, ends: 'never' };
    return { day: { ...w, n: 1, unit: 'day' }, week: { ...w, n: 1, unit: 'week' }, fortnight: { ...w, n: 2, unit: 'week' },
      month: { ...w, n: 1, unit: 'month' }, quarter: { ...w, n: 3, unit: 'month' } }[r.every];
  }
  const monthNumber = d => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));
  const cache = new WeakMap();
  // Every date the reminder falls on: from `remind.from` until it ends, the goal is due or done, or the year is over.
  function reminders(g) {
    if (!g.remind) return [];
    if (cache.has(g)) return cache.get(g);
    const r = repeatOf(g.remind), out = [];
    const limits = [g.stage === 'done' ? g.doneOn : g.due, r.ends === 'on' ? r.until : ''].filter(Boolean).sort();
    const end = limits[0] || '2027-12-31', most = r.ends === 'after' ? r.count : Infinity;
    const fits = d => {
      if (r.unit === 'day') return true;
      if (r.unit === 'week') return r.days.includes(weekday(d));
      const day = Number(d.slice(8));
      if (r.by === 'date') return day === r.dom;
      return weekday(d) === r.weekday && (r.nth === -1 ? addDays(d, 7).slice(0, 7) !== d.slice(0, 7) : Math.ceil(day / 7) === r.nth);
    };
    const steps = (first, d) => (r.unit === 'day' ? daysBetween(first, d) : r.unit === 'week' ? daysBetween(weekStart(first), weekStart(d)) / 7 : monthNumber(d) - monthNumber(first));
    for (let d = g.remind.from || rhythmStart(g); d <= end && out.length < most; d = addDays(d, 1)) if (fits(d) && (!out.length || steps(out[0], d) % r.n === 0)) out.push(d);
    cache.set(g, out);
    return out;
  }
  const hasReminder = (g, d) => reminders(g).includes(d);
  function reminderEvent(g, who) {
    const dates = reminders(g);
    if (!dates.length) return null;
    const r = repeatOf(g.remind), parts = [`FREQ=${{ day: 'DAILY', week: 'WEEKLY', month: 'MONTHLY' }[r.unit]}`];
    if (r.n > 1) parts.push(`INTERVAL=${r.n}`);
    if (r.unit === 'week') parts.push(`BYDAY=${r.days.map(d => BYDAY[d]).join(',')}`);
    if (r.unit === 'week' && r.days.length > 1) parts.push('WKST=SU');
    if (r.unit === 'month') parts.push(r.by === 'date' ? `BYMONTHDAY=${r.dom}` : `BYDAY=${r.nth}${BYDAY[r.weekday]}`);
    return { key: g.id + '_remind', date: dates[0], time: g.remind.time, rule: `RRULE:${parts.join(';')};COUNT=${dates.length}`, summary: `Reminder: ${g.title}${who}`, note: '' };
  }

  // Everything on the calendar for one day.
  function itemsOn(goals, d) {
    const out = [];
    for (const g of goals) {
      if (g.due === d) out.push({ kind: 'goal', goal: g, date: d, text: g.title, done: g.stage === 'done' });
      for (const s of g.steps) if (s.due === d) out.push({ kind: 'step', goal: g, step: s, date: d, text: s.text, done: !!s.done });
      if (hasReminder(g, d)) out.push({ kind: 'reminder', goal: g, date: d, text: g.title, done: false });
      if (hasSession(g, d)) out.push({ kind: 'session', goal: g, date: d, text: g.title, done: g.checkins.includes(d) });
    }
    return out;
  }

  // The family reminder: go through the goals together on the first Saturday of every month of 2027.
  const REVIEW = 'Monthly goal review';
  const isReview = d => d.startsWith('2027-') && weekday(d) === 6 && Number(d.slice(8)) <= 7;
  const reviewEvent = { key: 'review', date: '2027-01-02', time: '10:00', rule: 'RRULE:FREQ=MONTHLY;BYDAY=1SA;COUNT=12',
    summary: REVIEW, note: 'See what is done, what is stuck and what comes next.' };

  // Late items first, then the coming week.
  function upNext(goals, now, days = 7) {
    const late = goals.filter(g => g.stage !== 'done').flatMap(g => [
      ...(g.due && g.due < now ? [{ kind: 'goal', goal: g, date: g.due, text: g.title, done: false }] : []),
      ...g.steps.filter(s => s.due && s.due < now && !s.done).map(s => ({ kind: 'step', goal: g, step: s, date: s.due, text: s.text, done: false })),
    ]).sort((a, b) => (a.date < b.date ? -1 : 1));
    const soon = [];
    for (let i = 0; i < days; i++) soon.push(...itemsOn(goals, addDays(now, i)).filter(x => !x.done || x.date === now));
    const seen = new Set(); // only the next reminder of each goal, or a daily one would fill the list
    return [...late, ...soon.filter(x => x.kind !== 'reminder' || (!seen.has(x.goal.id) && seen.add(x.goal.id)))];
  }

  // The 42 days (or fewer) of a month grid, Sunday first.
  function monthGrid(month) {
    const first = weekStart(month + '-01'), out = [];
    for (let d = first; d.slice(0, 7) <= month || weekday(d) !== 0; d = addDays(d, 1)) out.push(d);
    return out;
  }
  const addMonths = (month, n) => { const [y, m] = month.split('-').map(Number); return fromUTC(new Date(Date.UTC(y, m - 1 + n, 1))).slice(0, 7); };

  const icsText = s => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
  // Lines longer than 75 bytes must be folded, without splitting a character.
  function fold(line) {
    const enc = new TextEncoder(); let out = '', size = 0;
    for (const ch of line) {
      const n = enc.encode(ch).length;
      if (size + n > 74) { out += '\r\n '; size = 1; }
      out += ch; size += n;
    }
    return out;
  }
  // What goes on an outside calendar, shared by the .ics file and the Google sync.
  function calendarEvents(goals, nameOf) {
    const out = [], compact = d => d.replace(/-/g, '');
    for (const g of goals) {
      const who = ` (${nameOf(g.who)})`, mark = on => (on ? 'Done: ' : '');
      if (g.due) out.push({ key: g.id, date: g.due, rule: '', summary: (mark(g.stage === 'done') || 'Goal due: ') + g.title + who, note: '' });
      for (const s of g.steps) if (s.due) out.push({ key: `${g.id}_${s.id}`, date: s.due, rule: '', summary: mark(s.done) + s.text + who, note: 'Step for: ' + g.title });
      const reminder = reminderEvent(g, who);
      if (reminder) out.push(reminder);
      if (!g.days.length) continue;
      const until = g.stage === 'done' ? g.doneOn : g.due || '2027-12-31';
      let d = rhythmStart(g);
      while (!g.days.includes(weekday(d))) d = addDays(d, 1); // the first event must fall on a rhythm day
      const by = g.days.map(x => BYDAY[x]).join(',');
      if (d <= until) out.push({ key: g.id + '_rhythm', date: d, rule: `RRULE:FREQ=WEEKLY;BYDAY=${by};UNTIL=${compact(until)}`, summary: g.title + who, note: '' });
    }
    return out;
  }
  function toICS(events, now = new Date()) {
    const stamp = now.toISOString().replace(/[-:]|\.\d+/g, ''), compact = d => d.replace(/-/g, '');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Goals 2027//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Family goals 2027'];
    const when = e => (e.time ? [`DTSTART:${compact(e.date)}T${e.time.replace(':', '')}00`, 'DURATION:PT30M']
      : [`DTSTART;VALUE=DATE:${compact(e.date)}`, `DTEND;VALUE=DATE:${compact(addDays(e.date, 1))}`]);
    const alarm = e => (e.time ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsText(e.summary)}`, 'TRIGGER:PT0M', 'END:VALARM'] : []);
    for (const e of events) lines.push('BEGIN:VEVENT', `UID:${e.key}@goals-2027`, `DTSTAMP:${stamp}`,
      ...when(e), `SUMMARY:${icsText(e.summary)}`,
      ...(e.note ? [`DESCRIPTION:${icsText(e.note)}`] : []), 'TRANSP:TRANSPARENT', ...(e.rule ? [e.rule] : []), ...alarm(e), 'END:VEVENT');
    return [...lines, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
  }

  const api = { REPEATS, normalizeRemind, reminders, hasReminder, STAGES, AREAS, GOAL_POINTS, CAMPS, SUMMIT, STEP_POINTS, CHECKIN_POINTS, today, addDays, addMonths, weekday, daysBetween, toUTC,
    merge, inverse, normalize, stageIndex, blocker, progress, percent, normalizePerson, groups, points, camp, streak, bestStreak, badges, hasSession, REVIEW, isReview, reviewEvent, itemsOn, upNext, monthGrid, calendarEvents, toICS };
  if (typeof module !== 'undefined') module.exports = api; else root.Logic = api;
})(globalThis);
