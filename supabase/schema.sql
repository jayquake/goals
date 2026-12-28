-- Family goals 2027. Safe to run again. It only touches things named goals_*,
-- so it can share a Supabase project with another app.
--
-- Anyone may be able to create an account in the project, so an account alone shows nothing.
-- People get in with their family's secret invite code. Families are made by hand:
--   insert into public.goals_families default values returning invite;

create table if not exists public.goals_families (
  id uuid primary key default gen_random_uuid(),
  invite uuid not null unique default gen_random_uuid(),
  created_at timestamptz not null default now()
);
create table if not exists public.goals_members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  family_id uuid not null references public.goals_families (id) on delete cascade,
  feed uuid not null unique default gen_random_uuid(), -- secret in this person's calendar address
  joined_at timestamptz not null default now()
);
create index if not exists goals_members_family on public.goals_members (family_id);
create table if not exists public.goals_records (
  family_id uuid not null references public.goals_families (id) on delete cascade,
  kind text not null check (kind in ('goals', 'people')),
  id text not null check (length(id) between 1 and 60),
  data jsonb not null check (jsonb_typeof(data) = 'object' and length(data::text) < 100000),
  updated_at timestamptz not null default now(),
  primary key (family_id, kind, id)
);

-- The signed-in person's family, or null.
create or replace function public.goals_family() returns uuid
language sql stable security definer set search_path = '' as
$$ select family_id from public.goals_members where user_id = (select auth.uid()) $$;

alter table public.goals_families enable row level security;
alter table public.goals_members enable row level security;
alter table public.goals_records enable row level security;

drop policy if exists goals_families_read on public.goals_families;
create policy goals_families_read on public.goals_families for select to authenticated using (id = (select public.goals_family()));
drop policy if exists goals_members_read on public.goals_members;
create policy goals_members_read on public.goals_members for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists goals_records_all on public.goals_records;
create policy goals_records_all on public.goals_records for all to authenticated
  using (family_id = (select public.goals_family())) with check (family_id = (select public.goals_family()));

revoke all on public.goals_families, public.goals_members, public.goals_records from anon, authenticated;
grant select on public.goals_families, public.goals_members to authenticated;
grant select, insert, update, delete on public.goals_records to authenticated;

-- Join with an invite code. Someone already in a family stays in it.
create or replace function public.goals_join(code uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return false; end if;
  insert into public.goals_members (user_id, family_id)
    select auth.uid(), f.id from public.goals_families f where f.invite = code
    on conflict (user_id) do nothing;
  return exists (select 1 from public.goals_members where user_id = auth.uid());
end $$;

-- The same merge as `merge` in js/logic.js: objects merge, everything else replaces.
create or replace function public.goals_merge(base jsonb, patch jsonb) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare k text; v jsonb;
begin
  if base is null or jsonb_typeof(base) <> 'object' then base := '{}'; end if;
  for k, v in select * from jsonb_each(patch) loop
    base := base || jsonb_build_object(k, case when jsonb_typeof(v) = 'object' then public.goals_merge(base -> k, v) else v end);
  end loop;
  return base;
end $$;

-- Change part of a record, so two people ticking different steps don't undo each other.
create or replace function public.goals_patch(k text, record text, patch jsonb) returns boolean
language plpgsql security invoker set search_path = '' as $$
begin
  update public.goals_records set data = public.goals_merge(data, patch), updated_at = now()
    where family_id = public.goals_family() and kind = k and id = record;
  return found;
end $$;

-- Everything the calendar feed needs, for whoever holds a member's secret address.
create or replace function public.goals_feed(code uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', r.kind, 'id', r.id, 'data', r.data)) filter (where r.id is not null), '[]')
  from public.goals_members m left join public.goals_records r on r.family_id = m.family_id
  where m.feed = code group by m.user_id
$$;

revoke execute on function public.goals_family(), public.goals_join(uuid), public.goals_merge(jsonb, jsonb), public.goals_patch(text, text, jsonb), public.goals_feed(uuid) from public, anon, authenticated;
grant execute on function public.goals_family(), public.goals_join(uuid), public.goals_merge(jsonb, jsonb), public.goals_patch(text, text, jsonb) to authenticated;
grant execute on function public.goals_feed(uuid) to anon;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'goals_records') then
    alter publication supabase_realtime add table public.goals_records;
  end if;
end $$;
