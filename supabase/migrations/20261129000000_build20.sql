-- Build #20 (2026-11-29): interest-flow support, event invites, caregiver
-- "Happy to help with" list. Additive only.

-- 1) Caregiver "Happy to help with" checklist storage.
alter table public.caregiver_profiles
  add column if not exists help_with text[];

-- 2) Event invites: a parent invites someone who is not on Opeari yet to
-- one specific care need. The token is the capability for the public
-- landing page; the inviter manages their own rows.
create table if not exists public.event_invites (
  id uuid primary key default gen_random_uuid(),
  care_need_id uuid not null references public.care_needs(id) on delete cascade,
  inviter_member_id uuid not null references public.members(id) on delete cascade,
  invitee_name text not null,
  contact text not null,
  token text not null unique,
  status text not null default 'pending',
  claimed_by_member_id uuid references public.members(id) on delete set null,
  claimed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists event_invites_inviter_idx
  on public.event_invites (inviter_member_id, created_at desc);
create index if not exists event_invites_contact_idx
  on public.event_invites (lower(contact));

alter table public.event_invites enable row level security;

drop policy if exists event_invites_inviter_select on public.event_invites;
create policy event_invites_inviter_select on public.event_invites
  for select to authenticated
  using (inviter_member_id = auth.uid());

drop policy if exists event_invites_inviter_insert on public.event_invites;
create policy event_invites_inviter_insert on public.event_invites
  for insert to authenticated
  with check (inviter_member_id = auth.uid());

drop policy if exists event_invites_inviter_update on public.event_invites;
create policy event_invites_inviter_update on public.event_invites
  for update to authenticated
  using (inviter_member_id = auth.uid())
  with check (inviter_member_id = auth.uid());

drop policy if exists event_invites_inviter_delete on public.event_invites;
create policy event_invites_inviter_delete on public.event_invites
  for delete to authenticated
  using (inviter_member_id = auth.uid());

-- 3) Public preview for the invite landing page. Returns ONLY the fields
-- the preview rules allow: inviter first name + last initial, kids first
-- names + ages (children_display), date/time window, neighborhood, kind,
-- suggested rate. Never address, notes, or health details.
create or replace function public.get_event_invite_preview(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  inv public.event_invites;
  need public.care_needs;
  inviter public.members;
  kids text;
begin
  select * into inv from public.event_invites where token = p_token;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select * into need from public.care_needs where id = inv.care_need_id;
  select * into inviter from public.members where id = inv.inviter_member_id;

  kids := nullif(need.children_display, '');
  if kids is null and need.notes_for_caregiver is not null then
    kids := nullif(substring(need.notes_for_caregiver from 'Children:\s*([^\n;]+)'), '');
  end if;

  return jsonb_build_object(
    'found', true,
    'status', inv.status,
    'inviter_name', case
      when inviter.first_name is null then 'A neighbor'
      when coalesce(inviter.last_name, '') = '' then inviter.first_name
      else inviter.first_name || ' ' || left(inviter.last_name, 1) || '.'
    end,
    'inviter_first_name', coalesce(inviter.first_name, 'Your host'),
    'children_display', kids,
    'neighborhood', inviter.neighborhood,
    'kind', need.kind,
    'care_type', need.care_type,
    'title', need.title,
    'hourly_rate', need.hourly_rate,
    'start_date', need.start_date,
    'end_date', need.end_date,
    'start_time', need.start_time,
    'end_time', need.end_time,
    'duration_type', need.duration_type,
    'days_needed', need.days_needed,
    'cadence', need.cadence
  );
end;
$$;

grant execute on function public.get_event_invite_preview(text) to anon, authenticated;

-- 4) Claim: after a new member signs up and is approved (a members row
-- exists), any event invites addressed to them become real directed
-- requests — the same 'care_need' notification a manual send creates —
-- so the request is waiting in their requests. Matches by explicit
-- token, by email, or by phone digits. Idempotent.
create or replace function public.claim_event_invites(p_token text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  me public.members;
  inv record;
  need public.care_needs;
  inviter public.members;
  claimed_count integer := 0;
  sched text;
  kids text;
  body text;
  ntitle text;
begin
  if auth.uid() is null then
    return 0;
  end if;

  select * into me from public.members where id = auth.uid();
  if not found then
    return 0;
  end if;

  for inv in
    select * from public.event_invites
    where status in ('pending', 'sent')
      and (
        (p_token is not null and token = p_token)
        or lower(btrim(contact)) = lower(me.email)
        or (
          me.phone is not null
          and length(regexp_replace(contact, '\D', '', 'g')) >= 10
          and regexp_replace(contact, '\D', '', 'g') = regexp_replace(me.phone, '\D', '', 'g')
        )
      )
  loop
    select * into need from public.care_needs where id = inv.care_need_id;
    if not found then
      continue;
    end if;
    select * into inviter from public.members where id = inv.inviter_member_id;

    kids := nullif(need.children_display, '');
    if kids is null and need.notes_for_caregiver is not null then
      kids := nullif(substring(need.notes_for_caregiver from 'Children:\s*([^\n;]+)'), '');
    end if;
    kids := coalesce(kids, 'the kids');

    if need.start_date is not null then
      sched := to_char(need.start_date, 'Dy, Mon FMDD');
      if need.start_time is not null and need.end_time is not null then
        sched := sched || ' • ' || to_char(need.start_time, 'FMHH:MI AM') || ' – ' || to_char(need.end_time, 'FMHH:MI AM');
      end if;
    else
      sched := '';
    end if;

    ntitle := case
      when coalesce(need.title, '') <> '' then 'New childcare request: ' || need.title
      else 'New childcare request'
    end;

    body := coalesce(inviter.first_name, 'A neighbor')
      || case when coalesce(inviter.last_name, '') <> '' then ' ' || left(inviter.last_name, 1) || '.' else '' end
      || ' sent you a childcare request for ' || kids
      || case when sched <> '' then ' — ' || sched else '' end
      || case when need.hourly_rate is not null then ' · $' || to_char(need.hourly_rate, 'FM999990.##') || '/hr' else '' end
      || '.';

    insert into public.notifications (user_id, type, title, body, from_user_id, care_need_id, link)
    values (me.id, 'care_need', ntitle, body, inv.inviter_member_id, need.id, '/village');

    update public.event_invites
      set status = 'claimed', claimed_by_member_id = me.id, claimed_at = now(), updated_at = now()
      where id = inv.id;

    claimed_count := claimed_count + 1;
  end loop;

  return claimed_count;
end;
$$;

grant execute on function public.claim_event_invites(text) to authenticated;
