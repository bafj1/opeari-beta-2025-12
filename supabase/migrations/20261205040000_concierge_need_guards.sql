-- ============================================================================
-- Concierge need guards (2026-12-05, caretaker-services build step 1)
-- ============================================================================
-- The care-need form now asks "What kind of care?" and stores the
-- answer in care_needs.service_type (the taxonomy column added
-- 2026-12-05; values shared with the referral form and profiles —
-- see src/lib/serviceKinds.ts). Babysitting and nannying are the
-- childcare family and flow exactly as before. Every other kind
-- (birth_doula, postpartum_doula, night_nurse, pet_care) is
-- CONCIERGE-ONLY: the Opeari team matches by hand, and the need
-- must never reach a caregiver surface.
--
-- The form never writes visibility='community' for a concierge
-- need and the parent's card offers no audience toggle for one —
-- but discovery must not rest on the client behaving. This
-- migration is the backstop, in the two places a caregiver can
-- read someone else's need:
--
--   1. community_need_previews() / community_need_preview(uuid) —
--      the open board. Both gain the childcare-family condition on
--      service_type, so even a row whose visibility was flipped to
--      'community' by any other path stays off the board.
--   2. The "Connected users can view care needs" RLS policy — the
--      connections discovery feed reads care_needs directly under
--      this policy. It gains the same condition. The owner's own
--      policies and the co-parent policies are separate and are
--      NOT touched: a family always reads its own needs, and a
--      co-parent the family shared with still reads the need they
--      were shared (sharing is the family's own act, not an
--      audience).
--
-- 'childcare' (the stored default) and NULL both read as the
-- childcare family, so every pre-taxonomy row behaves exactly as
-- today. Function bodies below are the production definitions
-- verbatim (pg_get_functiondef, 2026-12-05) plus the one added
-- condition in each.
--
-- Section 3 (added after verifier round 2) closes the one
-- remaining server-side disclosure: the event-invite preview and
-- claim RPCs, which generate care_need notifications for any need
-- holding a live invite. Both gain the same kind condition, and a
-- trigger retires a need's live invites the moment an edit moves
-- its kind out of the childcare family.
-- ============================================================================

-- ── 1a. The board browse RPC ─────────────────────────────
CREATE OR REPLACE FUNCTION public.community_need_previews()
 RETURNS TABLE(need_id uuid, parent_id uuid, parent_first_name text, parent_last_initial text, neighborhood text, kind text, care_type text, mothers_helper boolean, duration_type text, start_date date, end_date date, days_needed text[], cadence text, recur_count integer, start_time time without time zone, end_time time without time zone, children_display text, distance_miles double precision, tier integer, via_first_name text, via_last_initial text, schedule_fit boolean, interest_status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  me_is_test boolean;
  me_zip text;
begin
  if me is null then
    return;
  end if;
  if not public.is_approved_caregiver(me) then
    return;
  end if;
  select coalesce(m.is_test, false), public.member_zip(me)
    into me_is_test, me_zip
    from public.members m where m.id = me;
  if me_zip is null then
    return; -- no home zip on file: distance cannot be established
  end if;

  return query
  select
    n.id,
    n.member_id,
    owner.first_name,
    left(owner.last_name, 1),
    case when owner.privacy_show_location then owner.neighborhood else null end,
    n.kind,
    n.care_type,
    n.mothers_helper,
    n.duration_type,
    n.start_date,
    n.end_date,
    n.days_needed,
    n.cadence,
    n.recur_count,
    n.start_time,
    n.end_time,
    public.children_ages_only(n.children_display),
    dist.miles,
    t.tier,
    via_m.first_name,
    case when via_m.id is null then null else left(via_m.last_name, 1) end,
    fit.schedule_fit,
    ir.status
  from public.care_needs n
  join public.members owner on owner.id = n.member_id
  cross join lateral (
    select public.zip_distance_miles(me_zip, public.member_zip(n.member_id)) as miles
  ) dist
  cross join lateral (
    select public.connection_tier(me, n.member_id) as tier
  ) t
  left join public.members via_m
    on t.tier = 2 and via_m.id = public.mutual_connection(me, n.member_id)
  cross join lateral (
    select case
      when exists (
        select 1
        from public.caregiver_profiles cp
        where cp.user_id = me
          and cp.availability_days is not null
          and cardinality(cp.availability_days) > 0
          and n.days_needed is not null
          and cardinality(n.days_needed) > 0
          and exists (
            select 1
            from unnest(cp.availability_days) ad
            join unnest(n.days_needed) nd
              on lower(left(btrim(ad), 3)) = lower(left(btrim(nd), 3))
          )
      ) then true else false end as schedule_fit
  ) fit
  left join public.interest_requests ir
    on ir.request_id = n.id and ir.caregiver_id = me
  where n.visibility = 'community'
    and n.status = 'open'
    and n.is_active is distinct from false
    and coalesce(n.service_type, 'childcare') in ('childcare', 'babysitting', 'nanny')
    and n.member_id <> me
    and coalesce(owner.is_test, false) = me_is_test
    and dist.miles is not null
    and dist.miles <= public.community_radius_miles_for(coalesce(n.kind, n.care_type))
    and (coalesce(n.end_date, n.start_date) is null
         or coalesce(n.end_date, n.start_date) >= current_date)
    -- BATCH 2: the backups' head-start — a reopened community
    -- need stays out of browse until its opening instant.
    and (n.community_opens_at is null or n.community_opens_at <= now())
    and coalesce(ir.status, '') not in ('accepted', 'declined', 'dismissed')
    and not exists (
      select 1 from public.sits s
      where s.care_need_id = n.id and s.caregiver_member_id = me
    )
    and not exists (
      select 1 from public.notifications dn
      where dn.user_id = me and dn.type = 'care_need' and dn.care_need_id = n.id
    )
  order by t.tier asc, fit.schedule_fit desc,
    coalesce(n.reposted_at, n.created_at) desc, dist.miles asc, n.start_date asc nulls last;
end;
$function$;

-- ── 1b. The board detail RPC ─────────────────────────────
CREATE OR REPLACE FUNCTION public.community_need_preview(p_need_id uuid)
 RETURNS TABLE(need_id uuid, parent_id uuid, parent_first_name text, parent_last_initial text, neighborhood text, kind text, care_type text, mothers_helper boolean, duration_type text, start_date date, end_date date, days_needed text[], cadence text, recur_count integer, start_time time without time zone, end_time time without time zone, children_display text, hourly_rate numeric, distance_miles double precision, tier integer, via_first_name text, via_last_initial text, need_status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  me_is_test boolean;
  me_zip text;
begin
  if me is null then
    return;
  end if;
  if not public.is_approved_caregiver(me) then
    return;
  end if;
  select coalesce(m.is_test, false), public.member_zip(me)
    into me_is_test, me_zip
    from public.members m where m.id = me;

  return query
  select
    n.id,
    n.member_id,
    owner.first_name,
    left(owner.last_name, 1),
    case when owner.privacy_show_location then owner.neighborhood else null end,
    n.kind,
    n.care_type,
    n.mothers_helper,
    n.duration_type,
    n.start_date,
    n.end_date,
    n.days_needed,
    n.cadence,
    n.recur_count,
    n.start_time,
    n.end_time,
    public.children_ages_only(n.children_display),
    n.hourly_rate,
    dist.miles,
    t.tier,
    via_m.first_name,
    case when via_m.id is null then null else left(via_m.last_name, 1) end,
    n.status
  from public.care_needs n
  join public.members owner on owner.id = n.member_id
  cross join lateral (
    select public.zip_distance_miles(me_zip, public.member_zip(n.member_id)) as miles
  ) dist
  cross join lateral (
    select public.connection_tier(me, n.member_id) as tier
  ) t
  left join public.members via_m
    on t.tier = 2 and via_m.id = public.mutual_connection(me, n.member_id)
  where n.id = p_need_id
    and n.visibility = 'community'
    and coalesce(n.service_type, 'childcare') in ('childcare', 'babysitting', 'nanny')
    and n.member_id <> me
    and coalesce(owner.is_test, false) = me_is_test
    and me_zip is not null
    and dist.miles is not null
    and dist.miles <= public.community_radius_miles_for(coalesce(n.kind, n.care_type))
    -- BATCH 2: the backups' head-start, same line as browse.
    and (n.community_opens_at is null or n.community_opens_at <= now());
end;
$function$;

-- ── 2. The connections policy: childcare-family needs only ─────
drop policy "Connected users can view care needs" on public.care_needs;

create policy "Connected users can view care needs"
    on public.care_needs
    for select
    to public
    using (
        coalesce(service_type, 'childcare') in ('childcare', 'babysitting', 'nanny')
        and exists (
            select 1
            from public.connections
            where connections.status = 'accepted'
              and (
                  (connections.requester_id = auth.uid() and connections.recipient_id = care_needs.member_id)
                  or (connections.recipient_id = auth.uid() and connections.requester_id = care_needs.member_id)
              )
        )
    );

-- ── 3. The event-invite path: kind guards + retire on kind change ──
-- A need can hold a live event invite (created while it was a
-- childcare need) and then be EDITED into a concierge kind. Two
-- server paths would otherwise disclose it to the invitee: the
-- anonymous invite preview, and the automatic claim on sign-in,
-- which writes a care_need notification. Both are guarded below
-- (bodies verbatim from production, 2026-12-05, plus the guard),
-- and a trigger retires a need's live invites the moment its kind
-- leaves the childcare family, so the window closes at the edit
-- itself rather than at the invitee's next visit.

-- 3a. The automatic claim on sign-in.
CREATE OR REPLACE FUNCTION public.claim_event_invites(p_token text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  v_token record;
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
      -- BATCH 1 (item 4): expired invites no longer claim.
      and (expires_at is null or expires_at > now())
      -- BUILD #1: contact match is now the ONLY lane — a presented
      -- token no longer substitutes for it.
      and (
        lower(btrim(contact)) = lower(me.email)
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
    -- Caretaker-services (2026-12-05): a concierge-kind need is
    -- matched by the Opeari team by hand — it is never claimed into
    -- a request. The invite is retired (expired in place, the
    -- vocabulary the Batch 1 expiry already uses) so it cannot
    -- fire later either.
    if coalesce(need.service_type, 'childcare') not in ('childcare', 'babysitting', 'nanny') then
      update public.event_invites
        set expires_at = now(), updated_at = now()
        where id = inv.id;
      continue;
    end if;
    select * into inviter from public.members where id = inv.inviter_member_id;

    kids := nullif(need.children_display, '');
    if kids is null and need.notes_for_caregiver is not null then
      kids := nullif(substring(need.notes_for_caregiver from 'Children:\s*([^\n;]+)'), '');
    end if;
    -- Wave 1: the claim notification is a pre-acceptance surface —
    -- ages only, never names (the client generator already does this;
    -- the definer path now matches it).
    kids := coalesce(public.children_ages_only(kids), 'the kids');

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

  -- BUILD #1: the fail-soft mismatch signal. Nothing was claimed
  -- for the presented token, and a live invite carries it — its
  -- contact belongs to someone else.
  if claimed_count = 0 and p_token is not null then
    select ei.status, ei.expires_at into v_token
      from public.event_invites ei
     where ei.token = p_token;
    if found and v_token.status in ('pending', 'sent')
       and (v_token.expires_at is null or v_token.expires_at > now()) then
      return -1;
    end if;
  end if;

  return claimed_count;
end;
$function$;

-- 3b. The anonymous invite landing preview.
CREATE OR REPLACE FUNCTION public.get_event_invite_preview(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- BATCH 1 (item 4): an expired invite answers exactly like an
  -- unknown token — the landing page shows its unavailable state
  -- and nothing about the need leaks past the date.
  if inv.expires_at is not null and inv.expires_at <= now() then
    return jsonb_build_object('found', false);
  end if;

  select * into need from public.care_needs where id = inv.care_need_id;

  -- Caretaker-services (2026-12-05): a concierge-kind need is
  -- matched by hand — an invite tied to one answers exactly like
  -- an unknown token, so nothing about the need leaks.
  if coalesce(need.service_type, 'childcare') not in ('childcare', 'babysitting', 'nanny') then
    return jsonb_build_object('found', false);
  end if;

  select * into inviter from public.members where id = inv.inviter_member_id;

  kids := nullif(need.children_display, '');
  if kids is null and need.notes_for_caregiver is not null then
    kids := nullif(substring(need.notes_for_caregiver from 'Children:\s*([^\n;]+)'), '');
  end if;
  -- Wave 1: ages only leave the server on this pre-acceptance,
  -- anon-readable surface — never the names inside the raw line.
  kids := public.children_ages_only(kids);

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
$function$;

-- Retire live invites when a need leaves the childcare family.
create or replace function public.expire_invites_on_concierge_kind()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if coalesce(old.service_type, 'childcare') in ('childcare', 'babysitting', 'nanny')
     and coalesce(new.service_type, 'childcare') not in ('childcare', 'babysitting', 'nanny') then
    update public.event_invites
      set expires_at = now(), updated_at = now()
      where care_need_id = new.id
        and status in ('pending', 'sent')
        and (expires_at is null or expires_at > now());
  end if;
  return new;
end;
$function$;

drop trigger if exists care_needs_expire_invites_on_kind_change on public.care_needs;

create trigger care_needs_expire_invites_on_kind_change
  before update of service_type on public.care_needs
  for each row
  execute function public.expire_invites_on_concierge_kind();
