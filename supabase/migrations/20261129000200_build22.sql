-- Build #22 (2026-11-29) — "make it true."
-- Additive only. Five pieces:
--   1. sit_updates.edited_at — edits to a care update are visible in
--      the feed ("Edited"), part of the anti-fabrication structure.
--   2. play_ideas on care_needs + sits — the parent picks 2–3 age-band
--      activities on the request; they copy onto the booking at accept
--      so the care page reads them from the sits row like everything
--      else.
--   3. members.is_test + the four known test accounts flagged — test
--      accounts must never surface to real members (standing rule).
--   4. claim_event_invites: the claimed request notification deep-links
--      to the job detail (/jobs/<need>) instead of /village.
--   5. fulfill_care_need(p_sit_id): when a booking completes, its need
--      becomes 'filled' (the status the care_needs CHECK allows) —
--      care_needs UPDATE is owner-only, and the person ending care is
--      the caregiver, so the transition runs through this definer
--      function, callable only by a participant on a completed sit.

-- 1 ────────────────────────────────────────────────────────────────────
alter table public.sit_updates
    add column if not exists edited_at timestamptz;

-- 2 ────────────────────────────────────────────────────────────────────
alter table public.care_needs
    add column if not exists play_ideas text[] not null default '{}';
alter table public.sits
    add column if not exists play_ideas text[] not null default '{}';

-- 3 ────────────────────────────────────────────────────────────────────
alter table public.members
    add column if not exists is_test boolean not null default false;

update public.members
set is_test = true
where id in (
    '76d9afa2-2d33-499e-9bd9-4b6726fec4d6', -- breadafarrell+test@gmail.com (blank name)
    '5bb6f211-9b27-469e-b565-b8235878f9e9', -- breadafarrell+test1@gmail.com (blank name)
    '80271781-85b8-45b4-a0c5-6250f8c2eed9', -- Test Sitter (+alias QA account)
    '57c000cb-a28a-4fc0-89cb-46adbaa3ec90'  -- Test Family (+alias QA account)
);

-- 4 ────────────────────────────────────────────────────────────────────
create or replace function public.claim_event_invites(p_token text default null)
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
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
    values (me.id, 'care_need', ntitle, body, inv.inviter_member_id, need.id, '/jobs/' || need.id);

    update public.event_invites
      set status = 'claimed', claimed_by_member_id = me.id, claimed_at = now(), updated_at = now()
      where id = inv.id;

    claimed_count := claimed_count + 1;
  end loop;

  return claimed_count;
end;
$function$;

-- 5 ────────────────────────────────────────────────────────────────────
create or replace function public.fulfill_care_need(p_sit_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_need uuid;
    v_status text;
begin
    select care_need_id, status into v_need, v_status
    from public.sits
    where id = p_sit_id;

    if v_need is null or v_status <> 'completed' then
        return;
    end if;

    -- Only a participant on the booking may trigger the transition.
    if not exists (
        select 1 from public.sits s
        where s.id = p_sit_id
          and auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id)
    ) then
        return;
    end if;

    update public.care_needs
    set status = 'filled', updated_at = now()
    where id = v_need and status = 'open';
end;
$$;

revoke execute on function public.fulfill_care_need(uuid) from public, anon;
grant execute on function public.fulfill_care_need(uuid) to authenticated;
