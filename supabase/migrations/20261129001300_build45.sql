-- Build #45 (2026-11-29): community posting for care needs.
--
-- Founder direction (round 7): a care request should be able to go
-- out to the COMMUNITY — approved caregivers within a normal travel
-- distance — not only to the family's own village. Priority:
-- (1) connected sitters, (2) friends-of-friends (connected through
-- your people), (3) nearest by distance, schedule fit as tiebreak.
--
-- What this migration does:
--
-- 1. care_needs.visibility learns 'community' (the CHECK allowed
--    only 'village_only' and legacy 'local'). 'community' is NOT
--    added to the legacy broad SELECT policy
--    (care_requests_read_visible_open covers 'public'/'caregivers'),
--    so a community need's BASE ROW stays unreadable to anyone but
--    the owner, the co-parent and accepted connections — exactly as
--    a village_only need behaves today.
--
-- 2. zip_centroids: a reference table of US zip-code centroids
--    (GeoNames postal data, seeded in the companion migration).
--    Distance is computed server-side from zip codes only and is
--    expressed in words in the UI ("about 2 miles away") — no map
--    pin on a home, no live location, ever (standing rule).
--    RLS is on with NO policies and NO grants: only the security
--    definer functions below can read it.
--
-- 3. community_radius_miles(): the ONE named constant for "normal
--    travel distance" — 10 miles. Judgment call, founder-vetoable;
--    change it here and nowhere else.
--
-- 4. community_need_previews() / community_need_preview(uuid):
--    the ONLY door a non-connected caregiver has into a community
--    need. Security definer, gated inside: the caller must be an
--    approved caregiver member (a members row is itself the product
--    of waitlist approval; role caregiver/both or a caregiver
--    profile), the need must be open + community, the owner must
--    not be a test account unless the caller is one too (test
--    accounts never surface to real members, in either direction),
--    and the zip-to-zip distance must be within the radius —
--    unknown distance (missing zip) means not shown. The returned
--    field set is the staged preview set and nothing else: kind,
--    schedule window, neighborhood (when the family shows it),
--    children first names + ages (children_display), parent first
--    name + last initial. NO notes, NO rate, NO address, NO health
--    details — those stay behind the base row, which unlocks only
--    through an accepted connection (the parent picking the sitter
--    runs the build #38 send path, which ensures the connection).
--    Rows carry the priority tier (1 connected, 2 friends-of-
--    friends with the mutual connection's label, 3 community) and
--    a schedule-fit flag (the need's days overlap the caregiver's
--    stated availability days, when both are known).
--
-- 5. interest_context_for_parent(uuid[]): for the parent's
--    Interested lists — per pending interest, the same tier +
--    connection path + distance (parent zip to caregiver zip), so
--    connected and friends-of-friends hands sort first and every
--    row can say how far away the sitter is. Gated to the need's
--    owner / co-parent.
--
-- Notifications: community posting deliberately does NOT notify
-- eligible caregivers (no blast). Community needs are discovered
-- in the caregiver's "Community requests near you" browsing
-- section; expressing interest notifies the parent through the
-- existing interest flow, unchanged.

-- ── 1. visibility vocabulary ─────────────────────────────────────
alter table public.care_needs
  drop constraint care_requests_visibility_check;
alter table public.care_needs
  add constraint care_requests_visibility_check
  check (visibility = any (array['village_only', 'local', 'community']));

-- ── 2. zip centroids reference ───────────────────────────────────
create table if not exists public.zip_centroids (
  zip text primary key,
  lat double precision not null,
  lng double precision not null
);
alter table public.zip_centroids enable row level security;
-- No policies, no grants: security definer functions only.

-- ── 3. the radius constant ───────────────────────────────────────
create or replace function public.community_radius_miles()
returns double precision
language sql
immutable
as $function$
  select 10.0::double precision;
$function$;

-- ── distance + member helpers (internal; no direct grants) ───────
create or replace function public.zip_distance_miles(p_zip_a text, p_zip_b text)
returns double precision
language sql
stable
security definer
set search_path to 'public'
as $function$
  select case
    when a.lat is null or b.lat is null then null
    else 3958.8 * acos(least(1.0, greatest(-1.0,
      cos(radians(a.lat)) * cos(radians(b.lat)) * cos(radians(b.lng) - radians(a.lng))
      + sin(radians(a.lat)) * sin(radians(b.lat)))))
  end
  from (select lat, lng from public.zip_centroids where zip = left(btrim(coalesce(p_zip_a, '')), 5)) a
  full join (select lat, lng from public.zip_centroids where zip = left(btrim(coalesce(p_zip_b, '')), 5)) b on true;
$function$;

create or replace function public.member_zip(p_member_id uuid)
returns text
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce(
    (select nullif(btrim(cp.zip_code), '') from public.caregiver_profiles cp where cp.user_id = p_member_id),
    (select nullif(btrim(m.zip_code), '') from public.members m where m.id = p_member_id)
  );
$function$;

create or replace function public.is_approved_caregiver(p_member_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select exists (
    select 1 from public.members m
    where m.id = p_member_id
      and (m.role in ('caregiver', 'both')
           or exists (select 1 from public.caregiver_profiles cp where cp.user_id = p_member_id))
  );
$function$;

-- One mutual accepted connection between two members (the
-- friends-of-friends bridge), chosen deterministically, or null.
create or replace function public.mutual_connection(p_me uuid, p_other uuid)
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $function$
  select mid
  from (
    select (case when c1.requester_id = p_me then c1.recipient_id else c1.requester_id end) as mid
    from public.connections c1
    where c1.status = 'accepted'
      and (c1.requester_id = p_me or c1.recipient_id = p_me)
  ) mine
  where mid is not null
    and mid not in (p_me, p_other)
    and exists (
      select 1 from public.connections c2
      where c2.status = 'accepted'
        and ((c2.requester_id = mid and c2.recipient_id = p_other)
          or (c2.requester_id = p_other and c2.recipient_id = mid))
    )
  order by mid
  limit 1;
$function$;

-- Tier of `p_other` relative to `p_me`: 1 = accepted connection,
-- 2 = friends-of-friends (a mutual connection bridges them),
-- 3 = everyone else.
create or replace function public.connection_tier(p_me uuid, p_other uuid)
returns integer
language sql
stable
security definer
set search_path to 'public'
as $function$
  select case
    when exists (
      select 1 from public.connections c
      where c.status = 'accepted'
        and ((c.requester_id = p_me and c.recipient_id = p_other)
          or (c.requester_id = p_other and c.recipient_id = p_me))
    ) then 1
    when public.mutual_connection(p_me, p_other) is not null then 2
    else 3
  end;
$function$;

-- ── 4. community previews ────────────────────────────────────────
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
    and dist.miles <= public.community_radius_miles()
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

-- Single-need preview for the job page's community mode. Same gate
-- and same field set; unlike the browsing list it does not hide a
-- need the caregiver has already answered (the page renders her
-- state), but eligibility (approved caregiver, test match,
-- distance) is identical.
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
    and dist.miles <= public.community_radius_miles();
end;
$function$;

grant execute on function public.community_need_preview(uuid) to authenticated;

-- ── 5. parent-side interest context ──────────────────────────────
create or replace function public.interest_context_for_parent(p_need_ids uuid[])
returns table (
  need_id uuid,
  caregiver_id uuid,
  distance_miles double precision,
  tier integer,
  via_first_name text,
  via_last_initial text
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
begin
  if me is null then
    return;
  end if;

  return query
  select
    ir.request_id,
    ir.caregiver_id,
    public.zip_distance_miles(public.member_zip(n.member_id), public.member_zip(ir.caregiver_id)),
    t.tier,
    via_m.first_name,
    case when via_m.id is null then null else left(via_m.last_name, 1) end
  from public.interest_requests ir
  join public.care_needs n on n.id = ir.request_id
  cross join lateral (
    select public.connection_tier(n.member_id, ir.caregiver_id) as tier
  ) t
  left join public.members via_m
    on t.tier = 2 and via_m.id = public.mutual_connection(n.member_id, ir.caregiver_id)
  where ir.request_id = any (p_need_ids)
    and ir.status = 'pending'
    and (n.member_id = me or n.co_parent_member_id = me);
end;
$function$;

grant execute on function public.interest_context_for_parent(uuid[]) to authenticated;
