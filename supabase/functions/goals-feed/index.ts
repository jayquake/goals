// A calendar that Google, Apple and Outlook can subscribe to: /goals-feed?key=<secret>&who=family,<id>
// The secret is checked by goals_feed() in the database, so this runs without a sign-in.
// The rules come from the app itself, pinned to a commit. After changing calendar rules in
// js/logic.js, update the commit here and deploy again.
import 'https://raw.githubusercontent.com/jayquake/goals/51662ed/js/logic.js';

// deno-lint-ignore no-explicit-any
const L = (globalThis as any).Logic;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

Deno.serve(async req => {
  const url = new URL(req.url), key = url.searchParams.get('key') ?? '';
  const missing = () => new Response('No calendar here.', { status: 404 });
  if (!UUID.test(key)) return missing();
  const api = Deno.env.get('SUPABASE_ANON_KEY')!;
  const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/goals_feed`, {
    method: 'POST', headers: { apikey: api, Authorization: `Bearer ${api}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ code: key }),
  });
  if (!res.ok) return new Response('Try again later.', { status: 503 });
  const rows = await res.json();
  if (!rows) return missing();
  // deno-lint-ignore no-explicit-any
  const of = (kind: string) => rows.filter((r: any) => r.kind === kind);
  // deno-lint-ignore no-explicit-any
  const names = new Map(of('people').map((r: any) => [r.id, L.normalizePerson(r.id, r.data).name]));
  const who = url.searchParams.get('who')?.split(',');
  // deno-lint-ignore no-explicit-any
  const goals = of('goals').map((r: any) => L.normalize(r.id, r.data)).filter((g: any) => !who || who.includes(g.who));
  const events = [L.reviewEvent, ...L.calendarEvents(goals, (w: string) => (w === 'family' ? 'Family' : names.get(w) || 'Former member'))];
  const ics = L.toICS(events).replace('X-WR-CALNAME', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H\r\nX-PUBLISHED-TTL:PT1H\r\nX-WR-CALNAME');
  return new Response(ics, { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=300' } });
});
