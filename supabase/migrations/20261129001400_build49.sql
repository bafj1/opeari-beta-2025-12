-- ── Build #49: the care-request form pass ─────────────────────────
-- Round 8 founder review (2026-11-29 evening):
--   * Overnight stops being a peer kind and becomes a modifier:
--     care_needs gains `overnight` (the flag) and `overnight_rate`
--     (the suggested FLAT rate for the night). Legacy rows stored as
--     kind/care_type 'overnight' are folded onto babysitter +
--     overnight = true, so every surface reads one shape.
--   * Au pair joins the kind vocabulary. `kind` is unconstrained
--     text, so no constraint change is needed — the value is written
--     by the editor from this build on.
--   * Community radius follows the kind: babysitter and mother's
--     helper stay at the 10-mile constant, nanny widens to 20, and
--     au pair is effectively unlimited (live-in care is matched on
--     fit, not distance). community_need_previews() and
--     community_need_preview(uuid) are re-issued with the radius
--     line swapped for the kind-aware function; every other line is
--     identical to build #45.

alter table public.care_needs
  add column if not exists overnight boolean not null default false;
alter table public.care_needs
  add column if not exists overnight_rate numeric(6,2);

-- Legacy overnight rows: the kind becomes babysitter (the care that
-- was actually being asked for) and the modifier carries the night.
update public.care_needs
   set overnight = true,
       kind = 'babysitter',
       care_type = 'babysitter'
 where kind = 'overnight' or care_type = 'overnight';

-- ── kind-aware community radius ───────────────────────────────────
-- The one place the radius policy lives. community_radius_miles()
-- (build #45) stays as the default for any caller that does not know
-- the kind.
create or replace function public.community_radius_miles_for(p_kind text)
returns double precision
language sql
immutable
as $function$
  select case lower(coalesce(p_kind, ''))
    when 'nanny' then 20.0::double precision
    when 'au_pair' then 100000.0::double precision
    when 'aupair' then 100000.0::double precision
    when 'au-pair' then 100000.0::double precision
    else public.community_radius_miles()
  end;
$function$;

-- ── community_need_previews(): kind-aware radius (build #45 body,
--    one line changed: the radius comparison) ──────────────────────
create or replace function public.community_need_previews()
returns table (
  need_id uuid,
  parent_id uuid,
  parent_first_name text,
  parent_last_initial text,
  neighborhood text,
  kind text,
  care_type text,
  mothers_helper boolean,
  duration_type text,
  start_date date,
  end_date date,
  days_needed text[],
  cadence text,
  recur_count integer,
  start_time time,
  end_time time,
  children_display text,
  distance_miles double precision,
  tier integer,
  via_first_name text,
  via_last_initial text,
  schedule_fit boolean,
  interest_status text
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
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
    n.children_display,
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
    and n.member_id <> me
    and coalesce(owner.is_test, false) = me_is_test
    and dist.miles is not null
    and dist.miles <= public.community_radius_miles_for(coalesce(n.kind, n.care_type))
    and (coalesce(n.end_date, n.start_date) is null
         or coalesce(n.end_date, n.start_date) >= current_date)
    and coalesce(ir.status, '') not in ('accepted', 'declined', 'dismissed')
    and not exists (
      select 1 from public.sits s
      where s.care_need_id = n.id and s.caregiver_member_id = me
    )
    and not exists (
      select 1 from public.notifications dn
      where dn.user_id = me and dn.type = 'care_need' and dn.care_need_id = n.id
    )
  order by t.tier asc, fit.schedule_fit desc, dist.miles asc, n.start_date asc nulls last;
end;
$function$;

grant execute on function public.community_need_previews() to authenticated;

-- ── community_need_preview(uuid): kind-aware radius (build #45
--    body, one line changed) ───────────────────────────────────────
create or replace function public.community_need_preview(p_need_id uuid)
returns table (
  need_id uuid,
  parent_id uuid,
  parent_first_name text,
  parent_last_initial text,
  neighborhood text,
  kind text,
  care_type text,
  mothers_helper boolean,
  duration_type text,
  start_date date,
  end_date date,
  days_needed text[],
  cadence text,
  recur_count integer,
  start_time time,
  end_time time,
  children_display text,
  distance_miles double precision,
  tier integer,
  via_first_name text,
  via_last_initial text,
  need_status text
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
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
    n.duration_type,
    n.start_date,
    n.end_date,
    n.days_needed,
    n.cadence,
    n.recur_count,
    n.start_time,
    n.end_time,
    n.children_display,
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
    and n.member_id <> me
    and coalesce(owner.is_test, false) = me_is_test
    and me_zip is not null
    and dist.miles is not null
    and dist.miles <= public.community_radius_miles_for(coalesce(n.kind, n.care_type));
end;
$function$;

grant execute on function public.community_need_preview(uuid) to authenticated;
