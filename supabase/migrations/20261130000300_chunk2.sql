-- =====================================================================
-- Chunk 2 (2026-11-30, Breada's evening review of the shipped
-- facelift) — data layer. BRANCH FILE ONLY until the ship: nothing
-- here has been applied to production.
--
-- 1. care_needs.rate_mode / rate_basis — how a need's rate was set:
--    'sitter' (her profile rate is the term), 'budget' (the family's
--    suggestion), 'open' (no rate on the need — a caregiver proposes
--    one when she accepts and the family confirms). rate_basis is
--    the nanny framing: 'hourly' | 'monthly'.
--
-- 2. public.children_ages_only(text) — the SQL twin of the client
--    helper: "Kit, 2, Sam, 4" → "2 children · ages 2 and 4". Child
--    NAMES never leave the staged community preview again: both
--    community RPCs return the ages-only line, and the single-need
--    preview additionally returns hourly_rate (the rate is revealed
--    when a caregiver clicks into the request — engagement, per
--    the founder's chunk-2 direction — never on the browse list).
--
-- 3. public.care_need_view_stats — per-need view counts for the
--    POSTER only, the care-need twin of build #53's summary stats.
--    Writes happen only through record_care_need_view(), which
--    skips the owner and the co-parent; the client additionally
--    suppresses bot user agents before calling.
--
-- 4. public.care_need_rate_proposals — the one-step rate proposal
--    for open-rate needs: a caregiver proposes ("Accept at $X"),
--    the family confirms (the rate lands on the need) or declines.
--    One pending proposal per caregiver per need.
-- =====================================================================

-- ── 1. Rate mode + basis on care_needs ───────────────────────────
alter table public.care_needs
  add column if not exists rate_mode text
    check (rate_mode in ('sitter', 'budget', 'open')),
  add column if not exists rate_basis text
    check (rate_basis in ('hourly', 'monthly'));

-- ── 2. Ages-only children line ───────────────────────────────────
create or replace function public.children_ages_only(p_display text)
returns text
language plpgsql
immutable
as $function$
declare
  parts text[];
  part text;
  ages text[] := '{}';
  n int := 0;
begin
  if p_display is null or btrim(p_display) = '' then
    return null;
  end if;
  parts := string_to_array(p_display, ',');
  foreach part in array parts loop
    part := btrim(part);
    if part = '' then
      continue;
    elsif part ~ '^\d+\s*(mo|mos|yr|yrs|year|years)?\.?$' then
      ages := ages || regexp_replace(part, '\s*(yr|yrs|year|years)\.?$', '');
    elsif part !~ '^\(.*\)$' then
      n := n + 1;
    end if;
  end loop;
  if n = 0 then
    return null;
  end if;
  if array_length(ages, 1) is null then
    return n || case when n = 1 then ' child' else ' children' end;
  elsif array_length(ages, 1) = 1 then
    return n || case when n = 1 then ' child' else ' children' end || ' · age ' || ages[1];
  else
    return n || ' children · ages '
      || array_to_string(ages[1:array_length(ages, 1) - 1], ', ')
      || ' and ' || ages[array_length(ages, 1)];
  end if;
end;
$function$;

-- community_need_previews(): same body as build #49 except the
-- children line is ages-only (names never browse).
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

-- community_need_preview(uuid): the return shape GAINS hourly_rate
-- (revealed on click-in), so the function is dropped and recreated.
drop function if exists public.community_need_preview(uuid);

create function public.community_need_preview(p_need_id uuid)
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
  hourly_rate numeric,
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
    and n.member_id <> me
    and coalesce(owner.is_test, false) = me_is_test
    and me_zip is not null
    and dist.miles is not null
    and dist.miles <= public.community_radius_miles_for(coalesce(n.kind, n.care_type));
end;
$function$;

grant execute on function public.community_need_preview(uuid) to authenticated;

-- ── 3. View stats for the poster ─────────────────────────────────
create table if not exists public.care_need_view_stats (
  care_need_id uuid primary key references public.care_needs(id) on delete cascade,
  view_count integer not null default 0,
  last_viewed_at timestamptz
);

alter table public.care_need_view_stats enable row level security;

grant select on public.care_need_view_stats to authenticated;

create policy "Poster reads own need view stats"
  on public.care_need_view_stats for select
  using (exists (
    select 1 from public.care_needs n
    where n.id = care_need_view_stats.care_need_id
      and (n.member_id = auth.uid() or n.co_parent_member_id = auth.uid())
  ));

create or replace function public.record_care_need_view(p_need_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
begin
  if me is null then
    return;
  end if;
  -- The family's own views never count (owner + co-parent).
  if exists (
    select 1 from public.care_needs n
    where n.id = p_need_id
      and (n.member_id = me or n.co_parent_member_id = me)
  ) then
    return;
  end if;
  if not exists (select 1 from public.care_needs n where n.id = p_need_id) then
    return;
  end if;
  insert into public.care_need_view_stats (care_need_id, view_count, last_viewed_at)
  values (p_need_id, 1, now())
  on conflict (care_need_id) do update
    set view_count = public.care_need_view_stats.view_count + 1,
        last_viewed_at = now();
end;
$function$;

grant execute on function public.record_care_need_view(uuid) to authenticated;

-- ── 4. One-step rate proposals for open-rate needs ───────────────
create table if not exists public.care_need_rate_proposals (
  id uuid primary key default gen_random_uuid(),
  care_need_id uuid not null references public.care_needs(id) on delete cascade,
  caregiver_id uuid not null references public.members(id) on delete cascade,
  rate numeric not null check (rate > 0),
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'declined')),
  created_at timestamptz not null default now(),
  responded_at timestamptz
);

create unique index if not exists care_need_rate_proposals_one_pending
  on public.care_need_rate_proposals (care_need_id, caregiver_id)
  where status = 'pending';

create index if not exists care_need_rate_proposals_need_idx
  on public.care_need_rate_proposals (care_need_id);

alter table public.care_need_rate_proposals enable row level security;

grant select, insert, update on public.care_need_rate_proposals to authenticated;

-- Gated (delta audit blocker 8): the original check verified only
-- that the proposer is herself, so any signed-in member could file
-- a pending proposal — and fire the owner's notification — on any
-- need, including filled, archived, invisible and her own. A
-- proposal now requires an approved caregiver proposing on someone
-- else's OPEN, active, open-rate need that she can actually see:
-- a direct request (her care_need notification), an accepted
-- connection to the family (the baseline care_needs read lane), or
-- the community preview for the need.
create policy "Caregiver proposes her own rate"
  on public.care_need_rate_proposals for insert to authenticated
  with check (
    caregiver_id = auth.uid()
    and public.is_approved_caregiver(auth.uid())
    and exists (
      select 1 from public.care_needs n
      where n.id = care_need_rate_proposals.care_need_id
        and n.member_id <> auth.uid()
        and n.status = 'open'
        and n.rate_mode = 'open'
        and n.is_active is distinct from false
        and (
          exists (
            select 1 from public.notifications nt
            where nt.user_id = auth.uid()
              and nt.type = 'care_need'
              and nt.care_need_id = n.id
          )
          or exists (
            select 1 from public.connections c
            where c.status = 'accepted'
              and ((c.requester_id = auth.uid() and c.recipient_id = n.member_id)
                or (c.recipient_id = auth.uid() and c.requester_id = n.member_id))
          )
          or exists (
            select 1 from public.community_need_preview(n.id) p
          )
        )
    )
  );

create policy "Proposal parties can read proposals"
  on public.care_need_rate_proposals for select
  using (
    caregiver_id = auth.uid()
    or exists (
      select 1 from public.care_needs n
      where n.id = care_need_rate_proposals.care_need_id
        and n.member_id = auth.uid()
    )
  );

create policy "Family responds to proposals on own needs"
  on public.care_need_rate_proposals for update
  using (exists (
    select 1 from public.care_needs n
    where n.id = care_need_rate_proposals.care_need_id
      and n.member_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.care_needs n
    where n.id = care_need_rate_proposals.care_need_id
      and n.member_id = auth.uid()
  ));
