# Family goals 2027

A goal tracker for the family. Every goal belongs to one person or the whole family, and has a plan: steps to complete, with a percentage that rises as they are ticked off.

- **List**: what is up next, every goal with its steps, search, filters and badges
- **Calendar**: due dates, step dates and weekly rhythms, with ticking off by day
- **Process**: Idea → Planned → In progress → Done, by dragging or with buttons. Each stage has an entry rule

A goal has a due date or is ongoing. The family's monthly goal review falls on the first Saturday of each month

Steps (+15 m), check-ins (+5 m) and finished goals (+100 m) climb a 2,027 m mountain. Finishing a goal sets off confetti.

Each goal can also have its own reminder: daily, weekly, every two weeks, monthly, every three months, or a custom repeat like Google Calendar's (every N days, weeks or months, several weekdays, a date or the nth weekday, and an end). In the app it shows on the calendar and in a banner on the day. Phone notifications come from Google Calendar sync or the calendar file.

**Text messages are not built.** The goal form has a disabled option for them. They need a server that runs on a schedule and an SMS provider. That server can use `hasReminder` in `js/logic.js` to find the goals due for a reminder on a given day, and `remind.time` for the hour.

## Run it

**Online:** https://jayquake.github.io/goals/. Only email addresses on the family's list can join, and they need the invite link the first time.

On a computer there is nothing to install or build. Open `index.html` in a browser.

```bash
npm test
```

## Where goals are saved

- **Online**: in Supabase, live for everyone in the family. The project is set in `js/config.js`.
- **Opened from this folder**: only in that browser (`localStorage`).
- **Published as a Claude artifact**: in the page's shared database, live for everyone with access. The page must declare `db`, `user`, `downloads`, and `mcp` for `Google Calendar` with `list_calendars`, `list_events`, `create_event`, `update_event` and `delete_event`.

Online, each person subscribes their own calendar to a private address (Calendar → Sync to my calendar). Google decides how often it refreshes, sometimes only daily.

In the Claude artifact, Google Calendar sync runs one way (goals to calendar), and while a syncing person has the page open. The `.ics` download works everywhere.

## Putting it online

1. Run `supabase/schema.sql` in the Supabase SQL editor, then add the family and its email addresses with the two statements at the top of that file.
2. Deploy `supabase/functions/goals-feed` with JWT checking off. It checks its own secret.
3. In the repository's **Settings → Pages**, set **Source** to **GitHub Actions**. Every push to `main` then tests and deploys.

The invite link is the site address followed by `#join=` and the invite code. It only works for emails in `goals_emails`. To replace it: `update public.goals_families set invite = gen_random_uuid();`

**Continue with Google** appears by itself once the Google provider is switched on in Supabase (Authentication → Sign In / Providers). It needs an OAuth web client from Google Cloud with the callback `https://bffwiqssacxedytwjztk.supabase.co/auth/v1/callback`, and the site address under Authentication → URL Configuration → Redirect URLs.

A forgotten password has to be reset in the Supabase dashboard, because the project only sends email to its own team.

## Code

| File | What it does |
| --- | --- |
| `js/logic.js` | Rules: dates, stages, percent, points, streaks, calendar events |
| `js/sync.js` | Google Calendar sync without duplicates |
| `js/store.js` | Saving, in the browser or the shared database |
| `js/config.js` | Which Supabase project the online version uses |
| `supabase/` | Database rules and the calendar feed |
| `vendor/supabase.js` | supabase-js 2.121.0, unmodified |
| `js/app.js` | Screens and events |
