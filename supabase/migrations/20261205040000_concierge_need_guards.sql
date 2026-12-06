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
