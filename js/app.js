{
  const L = Logic, $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const mint = p => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const fmt = (d, o) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...o }).format(L.toUTC(d));
  const short = d => fmt(d, { month: 'short', day: 'numeric', ...(d.startsWith('2027') ? {} : { year: 'numeric' }) });
  const long = d => fmt(d, { weekday: 'long', month: 'long', day: 'numeric' });
  const LONG_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const clock = t => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).format(new Date(`2027-01-01T${t}:00Z`));
  const NTH = { 1: 'first', 2: 'second', 3: 'third', 4: 'fourth', '-1': 'last' };
  const listed = a => (a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1));
  function remindText(r) {
    if (r.every !== 'custom') return `${L.REPEATS[r.every]}${r.every === 'day' ? '' : ` on ${['month', 'quarter'].includes(r.every) ? 'the first ' : ''}${LONG_DAYS[r.weekday]}`} at ${clock(r.time)}`;
    const on = r.unit === 'week' ? ' on ' + listed(r.days.map(d => LONG_DAYS[d])) : r.unit === 'month' ? (r.by === 'date' ? ` on day ${r.dom}` : ` on the ${NTH[r.nth]} ${LONG_DAYS[r.weekday]}`) : '';
    return `Every ${r.n > 1 ? `${r.n} ${r.unit}s` : r.unit}${on} at ${clock(r.time)}${r.ends === 'on' ? `, until ${short(r.until)}` : r.ends === 'after' ? `, ${r.count} ${r.count === 1 ? 'time' : 'times'}` : ''}`;
  }
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const COLORS = ['light-dark(#0f7284,#6fd0e0)', 'light-dark(#b8560b,#ffab66)', 'light-dark(#7b3f98,#d9a5f0)', 'light-dark(#2f6db5,#8fc1ff)', 'light-dark(#8a6a00,#ecc94b)', 'light-dark(#a8326e,#ff9ac6)', 'light-dark(#4a5f3a,#b3d39a)'];

  let goals = [], people = [], loaded = false, undo = null, toastTimer;
  const now = () => L.today();
  const ui = { who: '', open: new Set(), drafts: {}, day: now(), month: now() < '2027-01-01' ? '2027-01' : now().slice(0, 7) };
  if (!ui.day.startsWith(ui.month)) ui.day = ui.month + '-01';
  const form = { id: null, days: [], steps: [], people: [], remindDays: [] };

  const byId = id => goals.find(g => g.id === id);
  const color = who => (who === 'family' ? 'var(--red)' : COLORS[Math.max(0, people.findIndex(p => p.id === who)) % COLORS.length]);
  const whoName = who => (who === 'family' ? 'Family' : people.find(p => p.id === who)?.name || 'Former member');
  const shown = () => goals.filter(g => !ui.who || g.who === ui.who);

  /* ---- saving, with undo ---- */
  function toast(text, onUndo) {
    clearTimeout(toastTimer); undo = onUndo || null;
    $('toast').firstElementChild.textContent = text;
    $('toast').lastElementChild.hidden = !undo;
    $('toast').hidden = false;
    toastTimer = setTimeout(() => { $('toast').hidden = true; undo = null; }, 7000);
  }
  function change(g, patch, text) {
    const back = L.inverse(g.raw, patch);
    store.patch('goals', g.id, patch);
    if (text) toast(text, () => store.patch('goals', g.id, back));
  }
  function move(g, stage) {
    const why = L.blocker(g, stage);
    if (why) {
      toast(`${why} Then “${g.title}” can move to ${L.STAGES[L.stageIndex(stage)].name}.`);
      if (/due date|rhythm/.test(why)) openGoal(g.id, why); else { ui.open.add(g.id); location.hash = 'list'; }
      return render();
    }
    if (stage !== g.stage) change(g, { stage, doneOn: stage === 'done' ? now() : null }, `Moved to ${L.STAGES[L.stageIndex(stage)].name}`);
  }
  function tickStep(g, sid, on) {
    const patch = { steps: { [sid]: { done: on ? now() : null } } };
    const left = g.steps.filter(s => !s.done && s.id !== sid).length;
    let text = on ? `+${L.STEP_POINTS} m` : 'Step reopened';
    if (!on && g.stage === 'done') Object.assign(patch, { stage: 'doing', doneOn: null });
    if (on && g.stage === 'planned') patch.stage = 'doing';
    // The last step finishes the goal, unless a weekly rhythm is still running.
    if (on && !left && !g.days.length && g.due && ['planned', 'doing'].includes(g.stage)) Object.assign(patch, { stage: 'done', doneOn: now() });
    else if (on && !left && g.stage !== 'done') text += '. Every step is done, so mark the goal done when you are ready.';
    change(g, patch, text);
  }
  function tickSession(g, d, on) {
    change(g, { checkins: { [d]: on ? true : null }, ...(on && ['idea', 'planned'].includes(g.stage) ? { stage: 'doing' } : {}) }, on ? `Checked in, +${L.CHECKIN_POINTS} m` : 'Check-in removed');
  }

  /* ---- drawing ---- */
  const meter = (pct, c) => `<span class="meter" style="--c:${c}"><i style="width:${pct}%"></i></span>`;
  const BELL = '<svg class="bell" viewBox="0 0 24 24" role="img" aria-label="Reminder"><path d="M12 2a2 2 0 0 0-2 2v.6A6.5 6.5 0 0 0 5.500 11v4L3.500 18h17l-2-3v-4A6.500 6.500 0 0 0 14 4.600V4a2 2 0 0 0-2-2ZM9.500 19.500a2.500 2.500 0 0 0 5 0Z"/></svg>';
  function itemRow(x, showDate) {
    const t = now(), g = x.goal, late = x.date < t && !x.done && x.kind !== 'session';
    const tag = x.kind === 'goal' ? 'Goal due' : x.kind === 'step' ? g.title : x.kind === 'reminder' ? `Reminder at ${clock(g.remind.time)}` : 'Weekly rhythm';
    const when = !showDate ? '' : late ? `<em class="late">was due ${short(x.date)}</em>, ` : x.date === t ? 'today, ' : `${fmt(x.date, { weekday: 'short' })} ${short(x.date)}, `;
    if (x.kind === 'reminder') return `<li class="item">${BELL}<span>${esc(x.text)}<small>${when}${tag}, ${esc(whoName(g.who))}</small></span><i class="dot" style="--c:${color(g.who)}"></i></li>`;
    return `<li class="item ${x.done ? 'done' : ''}"><input type="checkbox" id="i-${esc([x.kind, g.id, x.step?.id || x.date].join('-'))}" data-act="tick-${x.kind}" data-id="${esc(g.id)}" data-step="${esc(x.step?.id || '')}" data-date="${x.date}" ${x.done ? 'checked' : ''} ${x.kind === 'session' && x.date > t ? 'disabled' : ''} aria-label="${esc(x.text)}"><span>${esc(x.text)}<small>${when}${esc(tag)}, ${esc(whoName(g.who))}</small></span><i class="dot" style="--c:${color(g.who)}"></i></li>`;
  }

  const reviewRow = text => `<li class="item"><i class="dot" style="--c:var(--ink)"></i><span>${L.REVIEW}<small>${text}</small></span></li>`;

  const route = $('route'), routeLength = route.getTotalLength();
  const spot = m => route.getPointAtLength(routeLength * Math.min(1, m / L.SUMMIT));
  function drawHeader() {
    const total = L.points(goals), { current, next } = L.camp(total), t = now(), p = spot(total), weeks = L.streak(goals, t);
    $('climber').style.transform = `translate(${p.x}px,${p.y}px)`;
    if (loaded) requestAnimationFrame(() => requestAnimationFrame(() => $('climber').classList.add('moving'))); // jump to the starting spot, climb after that
    $('camps').innerHTML = L.CAMPS.slice(1).map(c => {
      const q = spot(c.at), label = c === next ? `${c.name}, ${c.at.toLocaleString('en-US')} m` : '';
      return `<circle cx="${q.x}" cy="${q.y}" r="5"/>` + (label ? `<rect x="${q.x + 40}" y="${q.y - 15}" width="${label.length * 8.6 + 16}" height="28" rx="5"/><text x="${q.x + 48}" y="${q.y + 5}">${label}</text>` : '');
    }).join('');
    $('height').textContent = `${total.toLocaleString('en-US')} m climbed`;
    $('nextcamp').textContent = next ? `${(next.at - total).toLocaleString('en-US')} m to ${next.name}` : 'You reached the summit';
    const wait = L.daysBetween(t, '2027-01-01');
    $('streak').textContent = weeks ? `${weeks} ${weeks === 1 ? 'week' : 'weeks'} in a row` : wait > 0 ? `2027 starts in ${wait} ${wait === 1 ? 'day' : 'days'}` : 'Tick one thing to start a streak';
  }
  function drawGroups() {
    const all = L.groups(goals, people);
    $('groups').innerHTML = all.map(x => `<button data-act="who" id="who-${esc(x.id)}" data-id="${esc(x.id)}" aria-pressed="${ui.who === x.id}"><b><span>${esc(x.name)}</span>${x.total ? x.percent + '%' : ''}</b>${meter(x.percent, color(x.id))}<small>${x.total ? `${x.done} of ${x.total} done` : 'No goals yet'}</small></button>`).join('')
      + `<button class="edit" id="edit-family" data-act="family">${people.length ? 'Edit family' : 'Add family members'}</button>`;
  }
  function goalRow(g) {
    const open = ui.open.has(g.id), pct = L.percent(g), done = g.steps.filter(s => s.done).length, id = esc(g.id), t = now();
    const late = g.due && g.due < t && g.stage !== 'done';
    const plan = g.steps.length ? `${done} of ${g.steps.length} steps` : g.days.length ? `${g.checkins.length} check-ins` : 'No plan yet';
    return `<article class="goal"><div class="row">
      <button class="open" id="open-${id}" data-act="open" data-id="${id}" aria-expanded="${open}"><h3>${esc(g.title)}</h3><small><i class="dot" style="--c:${color(g.who)}"></i>${esc(whoName(g.who))}${g.area ? ', ' + esc(g.area) : ''}</small></button>
      <div class="prog"><b>${pct}%</b> <span class="soft">${plan}</span>${meter(pct, color(g.who))}</div>
      <div class="when ${late ? 'error' : 'soft'}">${g.stage === 'done' && g.doneOn ? 'Done ' + short(g.doneOn) : g.due ? (late ? 'Late, ' : 'Due ') + short(g.due) : g.ongoing ? 'Ongoing' : 'No due date'}</div>
      <select class="stage" id="stage-${id}" data-id="${id}" data-change="stage" aria-label="Stage of ${esc(g.title)}">${L.STAGES.map(s => `<option value="${s.id}" ${s.id === g.stage ? 'selected' : ''}>${s.name}</option>`).join('')}</select>
      <button class="ed" id="edit-${id}" data-act="edit" data-id="${id}">Edit</button></div>
      ${open ? `<div class="plan">${g.remind ? `<p class="soft">${BELL} ${remindText(g.remind)}</p>` : ''}<h3>Steps to complete</h3><ul class="steps">${g.steps.map(s => `<li class="${s.done ? 'done' : ''}"><input type="checkbox" id="s-${id}-${esc(s.id)}" data-act="tick-step" data-id="${id}" data-step="${esc(s.id)}" ${s.done ? 'checked' : ''} aria-label="${esc(s.text)}"><span>${esc(s.text)}</span>${s.due ? `<small>${short(s.due)}</small>` : ''}</li>`).join('')}</ul>
        <form class="add" data-id="${id}"><input id="add-${id}" data-draft="${id}" value="${esc(ui.drafts[g.id] || '')}" maxlength="200" placeholder="${g.steps.length ? 'Next step' : 'What is the first step?'}" aria-label="New step for ${esc(g.title)}"><button>Add step</button></form>
        ${g.stage !== 'done' && !L.blocker(g, 'done') && L.progress(g) > 0 ? `<button class="finish ${pct === 100 ? 'primary' : ''}" data-act="finish" data-id="${id}">Mark goal done</button>` : ''}</div>` : ''}</article>`;
  }

  function drawBanner() {
    const t = now(), due = goals.filter(g => g.stage !== 'done' && L.hasReminder(g, t)).map(g => g.title);
    $('review-today').hidden = !L.isReview(t);
    $('goals-today').hidden = !due.length;
    $('goals-today').textContent = 'Reminder today: ' + due.join(', ');
    $('reminder').hidden = !L.isReview(t) && !due.length;
  }
  function drawList() {
    const next = L.upNext(shown(), now()), t = now();
    const review = Array.from({ length: 7 }, (_, i) => L.addDays(t, i + 1)).find(L.isReview); // on the day itself the banner says it
    $('upnext').innerHTML = next.length || review ? `<h2>Up next</h2><ul>${review ? reviewRow(`${fmt(review, { weekday: 'short' })} ${short(review)}, for the whole family`) : ''}${next.slice(0, 6).map(x => itemRow(x, true)).join('')}</ul>${next.length > 6 ? `<p class="soft">And ${next.length - 6} more on the <a href="#calendar">calendar</a></p>` : ''}` : '';
    const q = $('q').value.trim().toLowerCase(), stage = $('f-stage').value, area = $('f-area').value;
    const sorts = { due: (a, b) => (a.stage === 'done') - (b.stage === 'done') || (a.due || '9999').localeCompare(b.due || '9999'), progress: (a, b) => L.progress(b) - L.progress(a), title: (a, b) => a.title.localeCompare(b.title), created: (a, b) => b.created - a.created };
    const rows = shown().filter(g => (!stage || g.stage === stage) && (!area || g.area === area) && (!q || [g.title, ...g.steps.map(s => s.text)].join('\n').toLowerCase().includes(q))).sort(sorts[$('f-sort').value]);
    document.querySelector('.tools').hidden = !goals.length;
    $('goals').innerHTML = rows.length ? rows.map(goalRow).join('')
      : !loaded ? '' : goals.length ? '<p class="empty">No goals match. Clear the search or pick someone else above.</p>'
      : `<div class="empty"><h2>What should 2027 be about?</h2><p>Add the first goal, for one of you or the whole family, and plan the steps to complete it.</p><button class="primary" data-act="new">Add your first goal</button></div>`;
    $('badges').innerHTML = goals.length ? `<h2>Badges</h2><ul>${L.badges(goals).map(b => `<li class="${b.earned ? 'earned' : ''}"><svg viewBox="0 0 54 54" aria-hidden="true"><circle class="patch" cx="27" cy="27" r="25"/><path class="peak" d="M9 38L23 16L30 27L34 22L45 38Z"/></svg><span>${b.name}<small>${b.earned ? 'Earned' : `${b.have} of ${b.need} ${b.unit}`}</small></span></li>`).join('')}</ul>` : '';
  }

  function drawCalendar() {
    const list = shown(), t = now(), m = ui.month;
    const chip = x => `<span class="chip ${x.kind === 'goal' ? 'goal-due' : x.kind === 'reminder' ? 'bellchip' : ''} ${x.done ? 'done' : ''}" style="--c:${color(x.goal.who)}">${x.kind === 'reminder' ? BELL : ''}${esc(x.text)}</span>`;
    const dueIn = k => list.filter(g => g.due.startsWith(k)).length + list.flatMap(g => g.steps).filter(s => s.due.startsWith(k)).length;
    const items = L.itemsOn(list, ui.day);
    $('view-calendar').innerHTML = `<div class="calhead"><h2>${fmt(m + '-01', { month: 'long', year: 'numeric' })}</h2><button id="c-prev" data-act="month" data-n="-1">Previous</button><button id="c-today" data-act="today">Today</button><button id="c-next" data-act="month" data-n="1">Next</button><button id="c-sync" data-act="sync">Sync to my calendar</button></div>
      <div class="months">${Array.from({ length: 12 }, (_, i) => { const k = `2027-${String(i + 1).padStart(2, '0')}`, n = dueIn(k); return `<button id="m-${k}" data-act="goto" data-m="${k}" aria-pressed="${k === m}">${fmt(k + '-01', { month: 'short' })}<small>${n ? n + ' due' : '–'}</small></button>`; }).join('')}</div>
      <div class="cal"><div class="grid">${DAYS.map(d => `<div class="dow">${d}</div>`).join('')}${L.monthGrid(m).map(d => {
        const xs = L.itemsOn(list, d), review = L.isReview(d), n = xs.length + review, room = n > 3 ? 2 - review : 3;
        return `<button class="cell ${d.startsWith(m) ? '' : 'out'}" id="d-${d}" data-act="day" data-date="${d}" aria-pressed="${d === ui.day}" aria-label="${long(d)}, ${n} ${n === 1 ? 'item' : 'items'}"><b class="${d === t ? 'now' : ''}">${Number(d.slice(8))}</b>${review ? `<span class="chip goal-due" style="--c:var(--ink)">${L.REVIEW}</span>` : ''}${xs.slice(0, room).map(chip).join('')}${n > 3 ? `<span class="more">${n - 2} more</span>` : ''}<span class="dots">${review ? '<i class="dot" style="--c:var(--ink)"></i>' : ''}${xs.slice(0, 4).map(x => `<i class="dot" style="--c:${color(x.goal.who)}"></i>`).join('')}</span></button>`;
      }).join('')}</div>
      <aside class="day"><h3>${long(ui.day)}</h3>${items.length || L.isReview(ui.day) ? `<ul>${L.isReview(ui.day) ? reviewRow('First Saturday of the month, for the whole family') : ''}${items.map(x => itemRow(x)).join('')}</ul>` : '<p class="soft">Nothing planned.</p>'}<button id="c-add" data-act="new" data-due="${ui.day}">Add a goal due this day</button></aside></div>`;
  }

  function drawProcess() {
    const list = shown().sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
    $('view-process').innerHTML = `<div class="flow">${L.STAGES.map((s, i) => {
      const own = list.filter(g => g.stage === s.id);
      return `<section class="col" data-stage="${s.id}"><header><h2>${s.name}<span>${own.length}</span></h2><p>${s.rule}</p></header>${own.map(g => {
        const id = esc(g.id), pct = L.percent(g), prev = L.STAGES[i - 1], next = L.STAGES[i + 1];
        return `<article class="gcard" draggable="true" data-id="${id}"><button class="open" id="card-${id}" data-act="edit" data-id="${id}"><h3>${esc(g.title)}</h3><small><i class="dot" style="--c:${color(g.who)}"></i>${esc(whoName(g.who))}${g.due ? ', due ' + short(g.due) : g.ongoing ? ', ongoing' : ''}</small></button><div class="prog"><b>${pct}%</b>${meter(pct, color(g.who))}</div>
          <div class="moves">${prev ? `<button id="back-${id}" data-act="move" data-id="${id}" data-stage="${prev.id}" aria-label="Move back to ${prev.name}">Back</button>` : ''}${next ? `<button id="next-${id}" data-act="move" data-id="${id}" data-stage="${next.id}">${next.id === 'done' ? 'Finish' : 'Move to ' + next.name.toLowerCase()}</button>` : ''}</div></article>`;
      }).join('') || `<p class="soft">${i ? 'Move a goal here when it is ready.' : 'New goals without a due date start here.'}</p>`}</section>`;
    }).join('')}</div>`;
  }

  const view = () => (['calendar', 'process'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'list');
  function render() {
    // Redrawing must not steal the cursor or the scroll position of the strips.
    const el = document.activeElement, id = el?.id, sel = el?.matches?.('main input:not([type=checkbox])') ? [el.selectionStart, el.selectionEnd] : null;
    const strips = ['#groups', '.months'].map(s => [s, document.querySelector(s)?.scrollLeft || 0]);
    const v = view();
    for (const a of document.querySelectorAll('nav a')) a.hash === '#' + v ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
    for (const x of ['list', 'calendar', 'process']) $('view-' + x).hidden = x !== v;
    drawHeader(); drawGroups(); drawBanner();
    ({ list: drawList, calendar: drawCalendar, process: drawProcess })[v]();
    for (const [s, x] of strips) { const n = document.querySelector(s); if (n) n.scrollLeft = x; }
    const again = id && !el.isConnected && $(id);
    if (again) { again.focus({ preventScroll: true }); if (sel) again.setSelectionRange(...sel); }
  }

  /* ---- celebration ---- */
  function celebrate(g) {
    const shared = g.who === 'family';
    $('party').className = shared ? 'big' : '';
    $('party-who').textContent = shared ? 'The whole family did it' : `${whoName(g.who)} did it`;
    $('party-title').textContent = g.title;
    $('party-points').textContent = `+${L.GOAL_POINTS} m up the mountain`;
    const paint = ['#fbe9b4', '#6cc3d3', '#fff', '#e0342b', '#f2a93b', '#2c5f97'], r = n => Math.random() * n;
    $('confetti').innerHTML = Array.from({ length: shared ? 160 : 70 }, (_, i) => `<i style="left:${r(100)}%;background:${paint[i % 6]};--x:${r(160) - 80}px;--r:${r(1400) - 700}deg;animation-duration:${2.2 + r(2.4)}s;animation-delay:${r(shared ? 1.6 : 0.7)}s"></i>`).join('');
    for (const d of document.querySelectorAll('dialog[open]')) if (d.id !== 'party') return; // never cover someone's half-written form
    if (!$('party').open) $('party').showModal();
  }

  /* ---- goal form ---- */
  const options = (list, chosen) => list.map(([v, n]) => `<option value="${esc(v)}" ${v === chosen ? 'selected' : ''}>${esc(n)}</option>`).join('');
  function drawDays() { $('e-days').innerHTML = DAYS.map((d, i) => `<button type="button" id="day-${i}" data-act="weekday" data-i="${i}" aria-pressed="${form.days.includes(i)}">${d}</button>`).join(''); }
  function drawSteps() { $('e-steps').innerHTML = form.steps.map((s, i) => `<div class="srow"><input id="st-${i}" data-step-i="${i}" data-k="text" value="${esc(s.text)}" maxlength="200" placeholder="Step ${i + 1}" aria-label="Step ${i + 1}"><input type="date" id="sd-${i}" data-step-i="${i}" data-k="due" value="${s.due}" aria-label="Due date for step ${i + 1}"><button type="button" data-act="step-cut" data-i="${i}" aria-label="Remove step ${i + 1}">Remove</button></div>`).join(''); }
  function readRemind() {
    const every = $('e-remind').value, custom = every === 'custom', num = id => Number($(id).value);
    if (!every) return null;
    const base = { every, weekday: num(custom ? 'rc-weekday' : 'e-remind-day'), time: $('e-remind-time').value || '10:00' };
    return !custom ? base : { ...base, n: num('rc-n'), unit: $('rc-unit').value, days: [...form.remindDays].sort(), by: $('rc-by').value === 'date' ? 'date' : 'weekday',
      nth: $('rc-by').value === 'date' ? 1 : num('rc-by'), dom: num('rc-dom'), ends: document.querySelector('[name=rc-ends]:checked').value, until: $('rc-until').value || null, count: num('rc-count') };
  }
  function remindProblem(r) {
    if (r?.every !== 'custom') return '';
    const whole = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;
    return !whole(r.n, 99) ? 'Repeat every 1 to 99.' : r.unit === 'week' && !r.days.length ? 'Choose at least one day for the reminder.'
      : r.unit === 'month' && r.by === 'date' && !whole(r.dom, 31) ? 'Choose a day of the month from 1 to 31.'
      : r.ends === 'on' && !r.until ? 'Choose the date the reminder ends.' : r.ends === 'after' && !whole(r.count, 999) ? 'The reminder can repeat 1 to 999 times.' : '';
  }
  // The reminder as it would be saved. An unchanged one keeps its first date, so past reminders stay put.
  function planRemind(f, g) {
    if (!f.remind) return null;
    const next = L.normalizeRemind(f.remind), old = g?.remind, start = f.start || '2027-01-01';
    const same = old?.from && g.start === f.start && JSON.stringify({ ...old, from: '' }) === JSON.stringify(next);
    const saved = { ...next, from: same ? old.from : start > now() ? start : now() };
    return 'until' in saved ? { ...saved, until: saved.until || null } : saved;
  }
  const remindDates = (f, g) => L.reminders({ start: f.start, due: f.due, stage: 'planned', remind: planRemind(f, g) });
  function drawRemind() {
    const f = readForm(), r = f.remind, custom = r?.every === 'custom', problem = remindProblem(r);
    $('l-remind-day').hidden = !r || custom || r.every === 'day'; $('l-remind-time').hidden = !r; $('remind-custom').hidden = !custom;
    $('remind-day-label').textContent = ['month', 'quarter'].includes(r?.every) ? 'On the first' : 'On';
    for (const [id, n] of [['day', 'day'], ['week', 'week'], ['month', 'month']]) $('rc-unit').querySelector(`[value=${id}]`).textContent = Number($('rc-n').value) > 1 ? n + 's' : n;
    $('rc-week').hidden = $('rc-unit').value !== 'week'; $('rc-month').hidden = $('rc-unit').value !== 'month';
    const byDate = $('rc-by').value === 'date';
    $('rc-dom').hidden = !byDate; $('rc-weekday').hidden = byDate;
    $('rc-days').innerHTML = LONG_DAYS.map((d, i) => `<button type="button" id="rd-${i}" data-act="remind-day" data-i="${i}" aria-pressed="${form.remindDays.includes(i)}" aria-label="${d}">${d[0]}</button>`).join('');
    const dates = r && !problem ? remindDates(f, form.id && byId(form.id)) : [];
    $('remind-first').textContent = !r ? '' : problem || (dates.length ? `First one: ${long(dates[0])} at ${clock(r.time)}. ${dates.length === 1 ? 'It happens once.' : `${dates.length} in all, the last on ${short(dates.at(-1))}.`}` : 'No reminder falls before this ends.');
  }
  function drawWho(who) {
    const known = [['family', 'Family'], ...people.map(p => [p.id, p.name])];
    $('e-who').innerHTML = options(known.some(k => k[0] === who) ? known : [...known, [who, whoName(who)]], who);
  }
  function fillForm(f, id) {
    form.id = id || null; form.days = [...(f.days || [])]; form.steps = (f.steps || []).map(s => ({ ...s }));
    if (!form.steps.length && !id) form.steps = [{ text: '', due: '' }];
    $('edit-title').textContent = id ? 'Edit goal' : 'New goal';
    $('e-title').value = f.title || ''; $('e-start').value = f.start || ''; $('e-due').value = f.due || ''; $('e-ongoing').checked = !!f.ongoing; $('e-due').disabled = !!f.ongoing;
    drawWho(f.who || ui.who || 'family');
    $('e-remind').innerHTML = options([['', 'No reminder'], ...Object.entries(L.REPEATS)], f.remind?.every || '');
    $('e-remind-day').innerHTML = options(LONG_DAYS.map((d, i) => [String(i), d]), String(f.remind?.weekday ?? 6));
    $('e-remind-time').value = f.remind?.time || '10:00';
    const c = f.remind?.every === 'custom' ? f.remind : { n: 1, unit: 'week', days: [f.remind?.weekday ?? 6], by: 'weekday', nth: 1, weekday: f.remind?.weekday ?? 6, dom: 1, ends: 'never', count: 12 };
    form.remindDays = [...c.days];
    $('rc-n').value = c.n; $('rc-unit').value = c.unit; $('rc-dom').value = c.dom; $('rc-until').value = c.until || ''; $('rc-count').value = c.count;
    $('rc-by').innerHTML = options([['date', 'On day'], ...['1', '2', '3', '4', '-1'].map(k => [k, 'On the ' + NTH[k]])], c.by === 'date' ? 'date' : String(c.nth));
    $('rc-weekday').innerHTML = options(LONG_DAYS.map((d, i) => [String(i), d]), String(c.weekday));
    $('rc-ends-' + c.ends).checked = true;
    $('e-area').innerHTML = options([['', 'None'], ...L.AREAS.map(a => [a, a])], f.area || '');
    $('e-delete').hidden = !id; $('e-error').textContent = '';
    drawDays(); drawSteps(); drawRemind();
  }
  function openGoal(id, error) {
    const g = byId(id); if (!g) return;
    fillForm(g, id); $('e-error').textContent = error || '';
    if (!$('edit').open) $('edit').showModal();
  }
  const readForm = () => ({ title: $('e-title').value.trim(), who: $('e-who').value, area: $('e-area').value, start: $('e-start').value, due: $('e-ongoing').checked ? '' : $('e-due').value, ongoing: $('e-ongoing').checked, days: form.days, steps: form.steps, remind: readRemind() });
  function saveGoal() {
    const f = readForm();
    if (f.days.length && !f.due) f.ongoing = true;
    const g = form.id && byId(form.id), steps = f.steps.map(s => ({ ...s, text: s.text.trim() })).filter(s => s.text);
    const start = f.start || '2027-01-01', remind = planRemind(f, g);
    const error = !f.title ? 'Give the goal a name.' : f.due && f.start && f.due < f.start ? 'The due date is before the start date.'
      : f.due && f.days.length && f.due < start ? 'A weekly rhythm starts on Jan 1, 2027 unless you set an earlier start date.'
      : g && g.stage !== 'idea' && !f.due && !f.ongoing ? 'Goals past the idea stage need a due date, or Ongoing.' : remindProblem(f.remind) || (remind && !remindDates(f, g).length) ? remindProblem(f.remind) || 'No reminder falls before the goal or the reminder ends. Choose a more frequent one.' : form.id && !g ? 'Someone deleted this goal.' : '';
    $('e-error').textContent = error;
    if (error) return;
    const map = {}, scheduled = f.due || f.ongoing;
    steps.forEach((s, i) => { map[s.id || mint('s')] = { text: s.text, due: s.due || null, order: i, ...(s.id ? {} : { done: null }) }; });
    const data = { title: f.title, who: f.who, area: f.area, start: f.start || null, due: f.due || null, ongoing: f.ongoing, days: [...f.days].sort(), remind, steps: map };
    if (g) {
      for (const s of g.steps) if (!map[s.id]) map[s.id] = null;
      if (g.stage === 'done' && steps.some(s => !s.done)) Object.assign(data, { stage: 'doing', doneOn: null });
      if (g.stage === 'idea' && !g.raw.due && !g.raw.ongoing && scheduled) data.stage = 'planned';
      change(g, data, data.stage === 'planned' ? 'Goal saved and moved to Planned' : 'Goal saved');
    } else {
      const id = mint('g');
      ui.open.add(id); // before saving, which redraws the list
      store.put('goals', id, { ...data, stage: scheduled ? 'planned' : 'idea', created: Date.now() });
      toast(scheduled ? 'Goal added to Planned' : 'Goal added as an idea', () => store.remove('goals', id));
    }
    $('edit').close();
  }

  /* ---- family form ---- */
  function drawPeople() { $('people').innerHTML = form.people.map((p, i) => `<div class="prow"><input id="pn-${i}" data-person="${i}" value="${esc(p.name)}" maxlength="40" placeholder="Name" aria-label="Name"><button type="button" data-act="person-cut" data-i="${i}" aria-label="Remove ${esc(p.name || 'person')}">Remove</button></div>`).join(''); }
  function saveFamily() {
    const kept = form.people.map(p => ({ ...p, name: p.name.trim() })).filter(p => p.name);
    const cut = people.filter(p => !kept.some(k => k.id === p.id)), busy = cut.find(p => goals.some(g => g.who === p.id));
    const error = busy ? `${busy.name} still has goals. Give those to someone else first.` : '';
    $('f-error').textContent = error;
    if (error) return;
    kept.forEach((p, i) => {
      const data = { name: p.name, order: i }, old = people.find(x => x.id === p.id);
      if (!old) store.put('people', mint('p'), data);
      else if (old.name !== data.name || old.order !== i) store.patch('people', p.id, data);
    });
    for (const p of cut) { store.remove('people', p.id); if (ui.who === p.id) ui.who = ''; }
    $('family').close(); render();
  }

  /* ---- personal calendars ---- */
  const GOOGLE = 'Google Calendar', tab = mint('t');
  const eventsFor = who => [...(who.length ? [L.reviewEvent] : []), ...L.calendarEvents(goals.filter(g => who.includes(g.who)), whoName)];
  // `state` is private to the viewer: which calendar, whose goals, and which events were made there.
  const cal = { mcp: null, doc: null, state: null, list: null, who: ['family'], pick: '', busy: false, paused: false, note: '', ready: false, timer: 0 };

  async function startCalendar() {
    if (!globalThis.claude?.use) return;
    const [db, user, mcp] = await Promise.all([store.db, claude.use('user').catch(() => null), claude.use('mcp').catch(() => null)]);
    const uid = await user?.id();
    if (!db || !uid || !mcp) return;
    cal.doc = db.doc(`data/users/${uid}/calendar`);
    const snap = await cal.doc.get();
    cal.state = snap.exists ? structuredClone(snap.data()) : null;
    if (cal.state?.who) cal.who = [...cal.state.who];
    cal.mcp = mcp; cal.ready = true;
    drawSync(); syncSoon();
  }
  const google = async (tool, input) => (await cal.mcp.callTool(GOOGLE, tool, input, { cache: false })).payload;
  const problem = e => ({
    server_not_connected: 'Google Calendar isn’t connected to your Claude account. Add it in Claude’s settings under Connectors, then try again.',
    needs_reauth: 'Google Calendar needs you to sign in again, in Claude’s settings under Connectors.',
    selection_required: 'You have more than one Google Calendar connector. Choose which one this page should use, then try again.',
    approval_required: 'Claude needs your approval before this page can change your calendar.',
    not_in_manifest: 'This page isn’t allowed to use your Google Calendar.', consent_required: 'This page isn’t allowed to use your Google Calendar yet.',
    blocked_by_policy: 'Your account doesn’t allow this page to change Google Calendar.',
    tool_error: 'Google Calendar refused that. Check that you can add events to the calendar you chose.',
    rate_limited: 'Google Calendar is busy. Wait a minute, then sync again to finish the rest.', held_export: e?.message,
  })[e?.code] || 'Google Calendar didn’t answer. Sync again to finish; nothing will be added twice.';

  // Runs one job at a time for this person, across all their tabs and devices.
  async function exclusively(job) {
    if (cal.busy) return;
    cal.busy = true; cal.note = 'Syncing…'; drawSync();
    const lease = ttlMs => cal.doc.acquire({ holder: tab, ttlMs });
    let held = false;
    try {
      held = (await lease(120000)).acquired;
      if (!held) { cal.note = 'Another tab or device is syncing. Try again in a minute.'; return; }
      const snap = await cal.doc.get();
      if (!snap.exists) await cal.doc.set({ on: false });
      cal.state = structuredClone(snap.data() || {});
      const patch = async p => { await cal.doc.update(p); cal.state = L.merge(cal.state, p); };
      let calls = 0;
      await job(patch, async () => { if (++calls % 20 === 0) await lease(120000); });
      cal.paused = false;
    } catch (e) { cal.paused = true; cal.note = problem(e); }
    finally { if (held) await lease(1000).catch(() => {}); cal.busy = false; drawSync(); }
  }
  const syncTo = (who, patch, beat) => Sync.run({ events: eventsFor(who), known: cal.state.events, calendarId: cal.state.calendarId, call: google, save: events => patch({ events }), beat });
  const isOn = () => !!(cal.state?.on && cal.state.calendarId);
  const pending = () => Sync.size(Sync.plan(eventsFor(cal.state.who), cal.state.events));
  const doneNote = () => { cal.note = `In sync at ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`; };
  const syncNow = () => exclusively(async (patch, beat) => { if (isOn()) { await syncTo(cal.state.who, patch, beat); doneNote(); } });
  // After an error, wait for the person instead of hammering their calendar.
  function syncSoon() {
    clearTimeout(cal.timer);
    if (!cal.ready || !cal.fresh || !isOn() || cal.paused || !pending()) return;
    cal.timer = setTimeout(async () => { await syncNow(); syncSoon(); }, 3000);
  }
  const startSync = () => {
    const calendarId = $('sync-cal').value, name = $('sync-cal').selectedOptions[0].textContent, who = [...cal.who];
    return exclusively(async (patch, beat) => {
      if (cal.state.calendarId && cal.state.calendarId !== calendarId) await syncTo([], patch, beat); // clear the old calendar first
      await patch({ on: true, calendarId, name, who });
      await syncTo(who, patch, beat); doneNote();
    });
  };
  const stopSync = () => exclusively(async (patch, beat) => {
    await patch({ on: false });
    await syncTo([], patch, beat);
    cal.note = 'Stopped. The goal events are gone from your calendar.';
  });
  async function connect() {
    cal.note = 'Opening your calendars…'; drawSync();
    try {
      const list = []; let pageToken;
      do { const r = await google('list_calendars', { pageSize: 250, ...(pageToken ? { pageToken } : {}) }); list.push(...(r?.calendars || [])); pageToken = r?.nextPageToken; } while (pageToken);
      cal.list = list.filter(c => !/#holiday@|#contacts@/.test(c.id)); cal.note = '';
    } catch (e) { cal.note = problem(e); }
    drawSync();
  }

  function drawSync() {
    const names = [['family', 'Family'], ...people.map(p => [p.id, p.name])];
    const on = isOn(), off = cal.busy || !cal.fresh ? 'disabled' : '', chosen = cal.pick || cal.state?.calendarId;
    $('sync-body').innerHTML = `<fieldset><legend>Whose goals</legend><div class="ticks">${names.map(([id, n]) => `<label><input type="checkbox" id="sw-${esc(id)}" data-sync-who="${esc(id)}" ${cal.who.includes(id) ? 'checked' : ''} ${cal.busy ? 'disabled' : ''}>${esc(n)}</label>`).join('')}</div></fieldset>
      ${cal.ready ? `<h3>Google Calendar</h3><p class="soft">${on ? `Syncing to “${esc(cal.state.name || 'your calendar')}”. Changes go across while someone who syncs has this page open.` : 'Reminders, due dates, steps and weekly rhythms appear on the calendar you choose, and follow changes made here. Changes made in Google Calendar don’t come back.'}</p>
        ${cal.list ? `<label>Calendar<select id="sync-cal">${options(cal.list.map(c => [c.id, c.summary || c.id]), chosen)}</select></label><p class="soft">For a calendar your family shares, only one of you should sync, or everything shows twice.</p>` : ''}
        <div class="chips">${cal.list ? `<button class="primary" data-act="sync-start" ${off}>${on ? 'Save and sync' : 'Start syncing'}</button>` : `<button class="${on ? '' : 'primary'}" data-act="sync-connect" ${off}>${on ? 'Change calendar or goals' : 'Connect Google Calendar'}</button>`}
        ${on ? `<button data-act="sync-now" ${off}>Sync now</button>` : ''}${on || Object.values(cal.state?.events || {}).some(Boolean) ? `<button class="danger" data-act="sync-stop" ${off}>Stop and remove events</button>` : ''}</div>`
        : store.feed ? feedHelp()
        : `<p class="soft">Live Google Calendar sync works on the shared page in Claude, for accounts that can use connectors there.</p>`}
      <p role="status">${esc(cal.note)}</p>
      <h3>${store.feed ? 'Calendar file' : 'Apple, Outlook and others'}</h3><p class="soft">Download a calendar file and import it. It is a copy from today, so download it again after big changes.</p>
      <div class="chips"><button data-act="ics">Download calendar file</button><button data-act="close">Close</button></div>`;
  }

  // The online version gives each person a private address their calendar app can follow.
  function feedUrl() {
    const all = ['family', ...people.map(p => p.id)];
    return store.feed() + (all.every(id => cal.who.includes(id)) ? '' : `&who=${cal.who.map(encodeURIComponent).join(',')}`);
  }
  function feedHelp() {
    if (!store.feed() || !cal.who.length) return '<p class="soft">Choose whose goals to follow.</p>';
    const webcal = feedUrl().replace(/^https/, 'webcal');
    return `<h3>Follow in your calendar</h3><p class="soft">Do this once and changes made here keep coming across. Google can take up to a day to pick them up. Each of you does this with your own calendar.</p>
      <div class="chips"><a class="button primary" target="_blank" rel="noopener" href="https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}">Add to Google Calendar</a><a class="button" href="${esc(webcal)}">Add to Apple Calendar</a><button data-act="feed-copy">Copy address</button></div>
      <p class="soft">Use a computer for Google; its phone app can’t add calendars this way, but shows them afterwards. Keep the address private: anyone who has it can read these goals.</p>`;
  }
  const copy = async (text, done) => {
    try { await navigator.clipboard.writeText(text); toast(done); } catch { prompt('Copy this:', text); }
  };

  /* ---- signing in, on the online version only ---- */
  const INVITE = 'goals-2027-invite', gate = { state: '', isNew: false };
  function takeInvite() {
    const code = location.hash.match(/^#join=([0-9a-f-]{36})$/i)?.[1];
    if (code) { try { localStorage.setItem(INVITE, code); } catch { /* used now, just not remembered */ } gate.code = code; history.replaceState(null, '', location.pathname); }
    else { try { gate.code = localStorage.getItem(INVITE); } catch { gate.code = null; } }
  }
  function drawGate() {
    const out = gate.state !== 'outside';
    $('gate').hidden = gate.state === 'in'; $('account').hidden = gate.state !== 'in';
    document.body.classList.toggle('gated', gate.state !== 'in');
    $('gate-form').hidden = !gate.state;
    if (gate.state === 'in') return;
    $('gate-title').textContent = !out ? 'This account isn’t in the family' : gate.isNew ? 'Create your account' : 'Sign in';
    $('gate-text').textContent = !out ? 'Only the family’s own email addresses can open these goals. Sign out, then use the right one.'
      : gate.code ? 'You’re invited. Create an account, or sign in if you already have one, and you’ll join your family.' : 'Goals are private to your family. New here? Ask your family for the invite link.';
    $('gate-fields').hidden = !out; $('gate-google').hidden = !out || !gate.google; $('g-go').hidden = !out;
    $('g-go').textContent = gate.isNew ? 'Create account' : 'Sign in';
    $('g-other').textContent = !out ? 'Sign out' : gate.isNew ? 'I have an account' : 'Create an account';
    $('g-password').autocomplete = gate.isNew ? 'new-password' : 'current-password';
  }
  function onGate(state) {
    if (state === 'out' && gate.code) gate.isNew = true;
    if (state === 'in') { try { localStorage.removeItem(INVITE); } catch { /* nothing kept */ } }
    gate.state = state; $('status').textContent = ''; drawGate();
  }
  // Start the online version, finishing a Google sign-in if we have just come back from one.
  async function startOnline() {
    const back = new URLSearchParams(location.search), code = back.get('code');
    takeInvite(); drawGate(); $('status').textContent = 'Loading…';
    store.hasGoogle().then(on => { gate.google = on; drawGate(); }).catch(() => {}); // email still works
    let failed = back.has('error');
    if (code || failed) history.replaceState(null, '', location.pathname);
    if (code) failed = Boolean(await store.finishGoogle(code));
    await store.enter(gate.code);
    if (failed && gate.state === 'out') $('g-error').textContent = 'Google sign-in didn’t finish. Try again, or use your email and password.';
  }
  async function submitGate() {
    const email = $('g-email').value.trim(), password = $('g-password').value;
    $('g-error').textContent = !/^\S+@\S+$/.test(email) ? 'Enter your email address.' : password.length < (gate.isNew ? 8 : 1) ? (gate.isNew ? 'Use at least 8 characters for the password.' : 'Enter your password.') : '';
    if ($('g-error').textContent) return;
    $('g-go').disabled = true;
    try {
      const e = await store.signIn(email, password, gate.isNew);
      if (e) $('g-error').textContent = e.code === 'invalid_credentials' ? 'That email and password don’t match an account.'
        : e.code === 'user_already_exists' ? 'That email already has an account. Choose “I have an account” and sign in.' : e.code === 'weak_password' ? 'Choose a stronger password.' : 'That didn’t work. Check your connection and try again.';
      else { $('g-password').value = ''; await store.enter(gate.code); }
    } catch { $('g-error').textContent = 'That didn’t work. Check your connection and try again.'; }
    $('g-go').disabled = false;
  }

  async function exportCalendar() {
    const data = L.toICS(eventsFor(cal.who)), filename = 'family-goals-2027.ics';
    try {
      if (globalThis.claude?.use) {
        const downloads = await claude.use('downloads');
        if (!downloads) throw 0;
        await downloads.save({ filename, data });
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([data], { type: 'text/calendar' })); a.download = filename; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
      cal.note = '';
    } catch { cal.note = 'The calendar file was not saved.'; }
    drawSync();
  }

  /* ---- events ---- */
  const actions = {
    new: d => { fillForm({ due: d.due }); $('edit').showModal(); $('e-title').focus(); },
    edit: d => openGoal(d.id),
    close: () => { for (const d of document.querySelectorAll('dialog[open]')) d.close(); },
    delete: () => { const g = byId(form.id); $('edit').close(); if (!g) return; store.remove('goals', g.id); toast(`Deleted “${g.title}”`, () => store.put('goals', g.id, g.raw)); },
    open: d => { if (!ui.open.delete(d.id)) ui.open.add(d.id); render(); },
    who: d => { ui.who = ui.who === d.id ? '' : d.id; render(); },
    finish: d => move(byId(d.id), 'done'),
    move: d => move(byId(d.id), d.stage),
    undo: () => { const u = undo; $('toast').hidden = true; undo = null; u?.(); },
    'tick-step': (d, el) => tickStep(byId(d.id), d.step, el.checked),
    'tick-session': (d, el) => tickSession(byId(d.id), d.date, el.checked),
    'tick-goal': (d, el) => { move(byId(d.id), el.checked ? 'done' : 'doing'); render(); },
    month: d => { ui.month = L.addMonths(ui.month, Number(d.n)); ui.day = ui.month + '-01'; render(); },
    goto: d => { ui.month = d.m; ui.day = d.m + '-01'; render(); },
    today: () => { ui.day = now(); ui.month = ui.day.slice(0, 7); render(); },
    day: d => { ui.day = d.date; ui.month = d.date.slice(0, 7); render(); },
    'feed-copy': () => copy(feedUrl(), 'Calendar address copied'),
    google: async () => { if (await store.google().catch(() => true)) $('g-error').textContent = 'That didn’t work. Check your connection and try again.'; },
    'sign-out': () => store.signOut(),
    'gate-mode': () => { if (gate.state === 'outside') return store.signOut(); gate.isNew = !gate.isNew; $('g-error').textContent = ''; drawGate(); },
    ics: exportCalendar, sync: () => { if (store.feed && !cal.opened) { cal.opened = true; cal.who = ['family', ...people.map(p => p.id)]; } drawSync(); $('sync').showModal(); },
    'sync-connect': connect, 'sync-start': startSync, 'sync-stop': stopSync,
    'sync-now': () => { cal.paused = false; return syncNow(); },
    weekday: d => { const i = Number(d.i); form.days = form.days.includes(i) ? form.days.filter(x => x !== i) : [...form.days, i]; if (form.days.length && !$('e-due').value) { $('e-ongoing').checked = true; $('e-due').disabled = true; } drawDays(); $('day-' + i).focus(); },
    'remind-day': d => { const i = Number(d.i); form.remindDays = form.remindDays.includes(i) ? form.remindDays.filter(x => x !== i) : [...form.remindDays, i]; drawRemind(); $('rd-' + i).focus(); },
    'step-row': () => { form.steps.push({ text: '', due: '' }); drawSteps(); $('st-' + (form.steps.length - 1)).focus(); },
    'step-cut': d => { form.steps.splice(d.i, 1); drawSteps(); },
    family: () => { form.people = people.length ? people.map(p => ({ ...p })) : [{ name: '' }, { name: '' }]; $('f-error').textContent = ''; drawPeople(); $('family').showModal(); },
    'person-row': () => { form.people.push({ name: '' }); drawPeople(); $('pn-' + (form.people.length - 1)).focus(); },
    'person-cut': d => { form.people.splice(d.i, 1); drawPeople(); },
  };
  document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el) actions[el.dataset.act](el.dataset, el); });
  document.addEventListener('input', e => {
    const el = e.target, d = el.dataset;
    if (d.stepI) form.steps[d.stepI][d.k] = el.value;
    else if (d.person) form.people[d.person].name = el.value;
    else if (el.id === 'e-ongoing') { $('e-due').disabled = el.checked; drawRemind(); }
    else if (d.syncWho) cal.who = el.checked ? [...cal.who, d.syncWho] : cal.who.filter(x => x !== d.syncWho);
    else if (el.id === 'sync-cal') cal.pick = el.value;
    else if (/^(e-remind|rc-)|^e-(start|due)$/.test(el.id)) {
      if (el.id === 'rc-until') $('rc-ends-on').checked = true;
      if (el.id === 'rc-count') $('rc-ends-after').checked = true;
      drawRemind();
    }
    else if (d.draft) ui.drafts[d.draft] = el.value;
    else if (['q', 'f-stage', 'f-area', 'f-sort'].includes(el.id)) drawList();
  });
  document.addEventListener('change', e => { if (e.target.dataset.change === 'stage') { move(byId(e.target.dataset.id), e.target.value); render(); } });
  document.addEventListener('submit', e => {
    e.preventDefault();
    if (e.target.id === 'gate-form') return submitGate();
    if (e.target.id === 'form') return saveGoal();
    if (e.target.id === 'family-form') return saveFamily();
    const g = byId(e.target.dataset.id), text = (ui.drafts[g.id] || '').trim();
    if (!text) return;
    delete ui.drafts[g.id]; e.target.querySelector('input').value = '';
    change(g, { steps: { [mint('s')]: { text, done: null, due: null, order: Math.max(-1, ...g.steps.map(s => s.order)) + 1 } }, ...(g.stage === 'done' ? { stage: 'doing', doneOn: null } : {}) }, 'Step added');
  });
  let dragged = null;
  document.addEventListener('dragstart', e => { const c = e.target.closest?.('.gcard'); if (c) { dragged = c.dataset.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); } });
  document.addEventListener('dragover', e => { const c = e.target.closest?.('.col'); for (const x of document.querySelectorAll('.col.over')) if (x !== c) x.classList.remove('over'); if (dragged && c) { e.preventDefault(); c.classList.add('over'); } });
  document.addEventListener('drop', e => { const c = e.target.closest?.('.col'), g = byId(dragged); if (c && g) { e.preventDefault(); move(g, c.dataset.stage); } });
  document.addEventListener('dragend', () => { dragged = null; for (const x of document.querySelectorAll('.col.over')) x.classList.remove('over'); });
  addEventListener('hashchange', () => { if (/^#join=/.test(location.hash) && store.enter) location.reload(); else render(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); }); // a tab left open overnight picks up the new day

  /* ---- start ---- */
  $('f-stage').innerHTML = options([['', 'All stages'], ...L.STAGES.map(s => [s.id, s.name])], '');
  $('f-area').innerHTML = options([['', 'All areas'], ...L.AREAS.map(a => [a, a])], '');
  const store = createStore({
    onData(data) {
      const before = loaded && new Map(goals.map(g => [g.id, g.stage])), camp = L.camp(L.points(goals)).index;
      ({ goals, people } = data); loaded = true; cal.fresh = data.fresh;
      if ($('edit').open) drawWho($('e-who').value); // names can arrive after the form was reopened
      render(); syncSoon();
      if (!before) return;
      const met = goals.find(g => g.stage === 'done' && g.doneOn === now() && before.has(g.id) && before.get(g.id) !== 'done');
      const reached = L.camp(L.points(goals));
      if (met) celebrate(met);
      else if (reached.index > camp && undo) toast(`You reached ${reached.current.name}`, undo);
    },
    onStatus: text => { $('status').textContent = text; },
    onError: text => toast(text),
    onGate,
  });
  render();
  if (store.enter) startOnline().catch(() => {});
  startCalendar().catch(() => {}); // without it, the calendar file still works

  // When hosted, a new version reloads the page: carry the open form and filters across.
  const hot = globalThis.claude?.hot;
  const restore = s => {
    if (!s?.ui) return;
    Object.assign(ui, s.ui, { open: new Set(s.ui.open) });
    for (const [id, v] of Object.entries(s.filters)) $(id).value = v;
    if (s.goal) { fillForm(s.goal, s.id); $('edit').showModal(); }
    if (s.people) { form.people = s.people; drawPeople(); $('family').showModal(); }
    render();
  };
  hot?.snapshot?.(() => ({ ui: { ...ui, open: [...ui.open] }, filters: Object.fromEntries(['q', 'f-stage', 'f-area', 'f-sort'].map(i => [i, $(i).value])),
    goal: $('edit').open ? readForm() : null, id: form.id, people: $('family').open ? form.people : null }));
  if (hot?.ready) hot.ready(restore); else restore(hot?.data);
}
