-- ════════════════════════════════════════════════════════
-- 20261203003000 — Explore schedule match (2026-12-03)
--
-- GRANT / POLICY CHANGES IN THIS FILE (explicit, for the
-- weekly grant-diff probe):
--   · FUNCTION public.explore_caregivers(text, text, text,
--     numeric, integer): DROPPED (replaced — see below).
--     The replacement signature is dropped too, so the file
--     is safely re-runnable; nothing depends on the function
--     (clients reach it only through PostgREST).
--   · FUNCTION public.explore_caregivers(text, text, text,
--     numeric, integer, boolean): new signature (adds
--     p_only_covering). REVOKE EXECUTE from PUBLIC, anon;
--     GRANT EXECUTE to authenticated, service_role — the
--     same posture as the signature it replaces.
--   · No tables, no policies, no other functions change.
--     public.feature_flags is untouched: family_explore
--     stays DISABLED; this build ships as dark as PR #65.
--
-- WHAT CHANGES AND WHAT DOES NOT
--   explore_caregivers() is re-issued whole from
--   20261203002900_discovery_pair.sql §2 with exactly four
--   deltas, marked inline:
--     (1) two new return columns, needs_total and
--         needs_covered — counts about the VIEWER's own open
--         care needs and how many of their slots this
--         caregiver's availability covers. No new column
--         describes the caregiver: her availability days and
--         blocks were already profile-visible facts; the
--         counts are computed from the viewer's own rows.
--     (1b) two further return columns, need_days and
--         need_days_covered (visual rework, 2026-12-03):
--         the distinct ISO weekdays (1=Mon … 7=Sun) on which
--         the viewer has slots, and the subset of those
--         weekdays on which THIS caregiver covers at least
--         one slot — the same slot/pair join the counts use,
--         grouped by weekday instead of counted. They feed
--         the card's day-bubble strip; the counts in (1) are
--         computed exactly as before and do not change.
--     (2) p_only_covering: when true, only caregivers
--         covering ≥1 of the viewer's need slots are
--         returned. The degree ranking (order by degree,
--         sessions, distance) is byte-identical — the filter
--         only removes rows, never reorders them.
--     (3) cand carries three internal columns (schedule,
--         member/caregiver-profile availability blocks) that
--         feed the coverage math and are never returned.
--   Every privacy gate from the discovery-pair migration is
--   preserved verbatim: opt-in only, approved caregivers
--   only, never the viewer, never direct connections,
--   test-account separation, kind-aware radius, stranger-
--   tier projection.
--
-- THE COVERAGE RULE (one definition, used everywhere below)
--   Slots: the viewer's own care needs with status 'open',
--   is_active not false, and not past (coalesce(end_date,
--   start_date) is null or >= current_date — the same
--   not-past test community_need_previews uses). Each need
--   contributes slots:
--     · days_needed non-empty → one slot per distinct day
--       in days_needed (the recurring pattern's weekly
--       slots — the same day-set the sitter-side fit score
--       in Opportunities.tsx divides by);
--     · else, with a start_date → one slot on that date's
--       weekday (the one-time derivation Opportunities.tsx
--       and the server fit flag both use);
--     · else (no days, no date) → no slot: the need cannot
--       be placed in a week, so it is outside the count.
--   A slot's blocks derive from the need's start/end times
--   by the ScheduleGrid hour rule (normalizeScheduleForGrid
--   in src/components/common/ScheduleGrid.tsx — hour parts
--   only): Morning if start<12 and end>6; Afternoon if
--   start<17 and end>12; Evening if end>17 or start>=17.
--   A need with no times carries no block restriction (any
--   block overlaps) — the same day-only reading the server
--   schedule_fit flag gives a timeless need. A TIMED need
--   whose hours map to ZERO blocks under the hour rule
--   (it ends by 6 AM, e.g. 05:00–06:00, or is degenerate,
--   e.g. 12:00–12:00) sits outside the block model
--   entirely: it contributes no slot, so it is in neither
--   the numerator nor the denominator — counting it would
--   make 100% unreachable for every sitter, and calling it
--   covered by any block would overclaim. (Verifier Q1,
--   2026-12-03: the first issue counted such needs with an
--   empty block array; this exclusion is the fix.)
--   A caregiver covers a slot when her availability
--   includes the slot's weekday AND one of the slot's
--   blocks. Her per-day blocks derive with the precedence
--   of availabilityDetailOf (src/lib/sitHelpers.ts), the
--   canonical per-day derivation:
--     1. members.schedule {days, start_time, end_time} —
--        those days, blocks from the same hour rule;
--     2. members.schedule per-day grid (bare or under a
--        {grid} wrapper; entries are block arrays or
--        {blocks:[...]}) — per-day blocks; grid keys are
--        the day source when nothing else names days;
--     3. flat blocks — members.availability_blocks, falling
--        back to caregiver_profiles.availability_blocks —
--        applied to every available day;
--     4. a day with no blocks recorded anywhere carries
--        all three blocks (she stated the day, no block
--        restriction) — the day-only reading the server
--        schedule_fit flag already gives such a sitter.
--   Available days, when the schedule names none, are the
--   same coalesce(caregiver_profiles, members) days the
--   Explore card itself displays.
--   needs_total is the viewer's slot count (identical on
--   every row); needs_covered is this caregiver's covered
--   count. Both are 0 when the viewer has no qualifying
--   needs, and the client renders no line and no filter
--   chip in that case.
-- ════════════════════════════════════════════════════════

drop function if exists public.explore_caregivers(text, text, text, numeric, integer);
drop function if exists public.explore_caregivers(text, text, text, numeric, integer, boolean);

create function public.explore_caregivers(
    p_language      text default null,
    p_day           text default null,
    p_kind          text default null,
    p_max_rate      numeric default null,
    p_limit         integer default 30,
    p_only_covering boolean default false
)
returns table (
    member_id           uuid,
    first_name          text,
    last_initial        text,
    neighborhood        text,
    avatar_url          text,
    languages           text[],
    availability_days   text[],
    hourly_rate         numeric,
    rate_basis_children numeric,
    sessions_count      integer,
    referred_by_count   integer,
    degree              integer,
    via_first_name      text,
    via_last_initial    text,
    distance_miles      double precision,
    needs_total         integer,
    needs_covered       integer,
    need_days           integer[],
    need_days_covered   integer[]
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
    me         uuid := auth.uid();
    me_is_test boolean;
    me_zip     text;
    radius     double precision :=
        public.community_radius_miles_for(coalesce(nullif(btrim(p_kind), ''), 'babysitting'));
begin
    if me is null then
        return;
    end if;

    select coalesce(m.is_test, false)
      into me_is_test
      from public.members m
     where m.id = me;
    if not found then
        return;
    end if;

    me_zip := public.member_zip(me);
    if me_zip is null then
        return; -- no home zip on file: distance cannot be established
    end if;

    return query
    with mine as (
        select case when c.requester_id = me then c.recipient_id
                    else c.requester_id end as mid
          from public.connections c
         where c.status = 'accepted'
           and (c.requester_id = me or c.recipient_id = me)
    ),
    -- ── SCHEDULE MATCH (1 of 3): the viewer's own slots ──
    my_needs as (
        select
            n.id,
            n.days_needed,
            n.start_date,
            case
                when n.start_time is not null and n.end_time is not null then
                    array_remove(array[
                        case when extract(hour from n.start_time)::int < 12
                                  and extract(hour from n.end_time)::int > 6
                             then 'Morning' end,
                        case when extract(hour from n.start_time)::int < 17
                                  and extract(hour from n.end_time)::int > 12
                             then 'Afternoon' end,
                        case when extract(hour from n.end_time)::int > 17
                                  or extract(hour from n.start_time)::int >= 17
                             then 'Evening' end
                    ], null)
            end as blocks
          from public.care_needs n
         where n.member_id = me
           and n.status = 'open'
           and n.is_active is distinct from false
           and (coalesce(n.end_date, n.start_date) is null
                or coalesce(n.end_date, n.start_date) >= current_date)
    ),
    my_slots as (
        select mn.id as need_id, d.dow, mn.blocks
          from my_needs mn
          cross join lateral (
              select distinct
                  case left(lower(btrim(x)), 3)
                      when 'mon' then 1 when 'tue' then 2
                      when 'wed' then 3 when 'thu' then 4
                      when 'fri' then 5 when 'sat' then 6
                      when 'sun' then 7
                  end as dow
                from unnest(coalesce(mn.days_needed, '{}'::text[])) as x
          ) d
         where cardinality(coalesce(mn.days_needed, '{}'::text[])) > 0
           and d.dow is not null
           -- Zero-block timed needs are outside the block
           -- model (see header): no slot. Timeless needs
           -- (blocks is null) always slot.
           and (mn.blocks is null or cardinality(mn.blocks) > 0)
        union all
        select mn.id, extract(isodow from mn.start_date)::int, mn.blocks
          from my_needs mn
         where cardinality(coalesce(mn.days_needed, '{}'::text[])) = 0
           and mn.start_date is not null
           and (mn.blocks is null or cardinality(mn.blocks) > 0)
    ),
    slot_total as (
        select count(*)::int as total from my_slots
    ),
    -- SCHEDULE MATCH (1b of 3): the distinct weekdays the
    -- viewer's slots fall on — identical on every row, like
    -- needs_total. Empty array when the viewer has no slots.
    slot_days as (
        select array_agg(distinct s.dow order by s.dow) as days
          from my_slots s
    ),
    cand as (
        select
            cg.id,
            cg.first_name,
            left(cg.last_name, 1) as last_initial,
            case when cg.privacy_show_location then cg.neighborhood else null end as neighborhood,
            cg.avatar_url,
            coalesce(cp.languages, cg.languages) as languages,
            coalesce(cp.availability_days, cg.availability_days) as availability_days,
            -- caregiver_profiles.hourly_rate is stored as text;
            -- only a clean numeric string becomes a rate.
            case when cp.hourly_rate ~ '^\d+(\.\d+)?$'
                 then cp.hourly_rate::numeric end as hourly_rate,
            cp.rate_basis_children::numeric as rate_basis_children,
            public.zip_distance_miles(me_zip, public.member_zip(cg.id)) as miles,
            public.connection_tier(me, cg.id) as tier,
            (select count(*)::int
               from public.sits s
              where s.caregiver_member_id = cg.id
                and (s.status = 'completed'
                     or (s.care_ended_at is not null and s.arrived_at is not null))
            ) as sessions,
            coalesce(((public.get_referred_by(cg.id) ->> 'count'))::int, 0) as referred_by,
            case
                when exists (
                        select 1 from public.sits s
                         where s.caregiver_member_id = cg.id
                           and (s.status = 'completed'
                                or (s.care_ended_at is not null and s.arrived_at is not null))
                           and (s.family_member_id in (select mid from mine)
                                or s.co_parent_member_id in (select mid from mine))
                     )
                     or exists (
                        select 1 from public.endorsements e
                         where e.recipient_id = cg.id
                           and coalesce(e.author_id, e.endorser_id) in (select mid from mine)
                           and coalesce(e.is_visible, false)
                     )
                    then 1
                when exists (select 1 from public.caregiver_referrals cr where cr.caregiver_id = cg.id)
                     or exists (
                        select 1 from public.endorsements e
                         where e.recipient_id = cg.id
                           and coalesce(e.is_visible, false)
                     )
                    then 2
                else 3
            end as degree,
            via_m.first_name as via_first_name,
            case when via_m.id is null then null else left(via_m.last_name, 1) end as via_last_initial,
            -- SCHEDULE MATCH (3 of 3): internal coverage inputs.
            -- Never returned — they feed the pairs lateral below.
            cg.schedule as sched,
            cg.availability_blocks as member_blocks,
            cp.availability_blocks as profile_blocks
          from public.members cg
          left join public.caregiver_profiles cp on cp.user_id = cg.id
          left join public.members via_m
            on public.mutual_connection(me, cg.id) = via_m.id
         where cg.id <> me
           and public.is_approved_caregiver(cg.id)
           and coalesce(cg.privacy_appear_in_search, false)
           and coalesce(cg.is_test, false) = me_is_test
           and public.connection_tier(me, cg.id) <> 1
    ),
    -- ── SCHEDULE MATCH (2 of 3): per-caregiver day/block
    -- pairs, derived with availabilityDetailOf's precedence.
    pairs as (
        select c.id as caregiver_id, db.dow, db.block
          from cand c
          cross join lateral (
              with
              sched_days as (
                  select distinct
                      case left(lower(btrim(x)), 3)
                          when 'mon' then 1 when 'tue' then 2
                          when 'wed' then 3 when 'thu' then 4
                          when 'fri' then 5 when 'sat' then 6
                          when 'sun' then 7
                      end as dow
                    from jsonb_array_elements_text(
                        case when jsonb_typeof(c.sched -> 'days') = 'array'
                             then c.sched -> 'days' else '[]'::jsonb end
                    ) as x
              ),
              gridobj as (
                  select case
                      when jsonb_typeof(c.sched -> 'grid') = 'object'
                          then c.sched -> 'grid'
                      when jsonb_typeof(c.sched) = 'object'
                           and jsonb_typeof(c.sched -> 'days') is distinct from 'array'
                          then c.sched
                      else '{}'::jsonb
                  end as g
              ),
              grid_entries as (
                  select
                      case left(lower(btrim(e.k)), 3)
                          when 'mon' then 1 when 'tue' then 2
                          when 'wed' then 3 when 'thu' then 4
                          when 'fri' then 5 when 'sat' then 6
                          when 'sun' then 7
                      end as dow,
                      array(
                          select case left(lower(btrim(b)), 3)
                              when 'mor' then 'Morning'
                              when 'aft' then 'Afternoon'
                              when 'eve' then 'Evening'
                          end
                            from jsonb_array_elements_text(
                                case when jsonb_typeof(e.v) = 'array' then e.v
                                     else coalesce(e.v -> 'blocks', '[]'::jsonb) end
                            ) as b
                           where case left(lower(btrim(b)), 3)
                              when 'mor' then 'Morning'
                              when 'aft' then 'Afternoon'
                              when 'eve' then 'Evening' end is not null
                      ) as blocks
                    from gridobj go
                    cross join lateral jsonb_each(go.g) as e(k, v)
              ),
              eff_days as (
                  select sd.dow from sched_days sd where sd.dow is not null
                  union
                  select case left(lower(btrim(x)), 3)
                      when 'mon' then 1 when 'tue' then 2
                      when 'wed' then 3 when 'thu' then 4
                      when 'fri' then 5 when 'sat' then 6
                      when 'sun' then 7 end
                    from unnest(coalesce(c.availability_days, '{}'::text[])) as x
                   where not exists (select 1 from sched_days sd where sd.dow is not null)
                  union
                  select ge.dow from grid_entries ge
                   where ge.dow is not null
                     and not exists (select 1 from sched_days sd where sd.dow is not null)
                     and cardinality(coalesce(c.availability_days, '{}'::text[])) = 0
              ),
              flat_blocks as (
                  select array(
                      select case left(lower(btrim(b)), 3)
                          when 'mor' then 'Morning'
                          when 'aft' then 'Afternoon'
                          when 'eve' then 'Evening'
                      end
                        from unnest(
                            case when cardinality(coalesce(c.member_blocks, '{}'::text[])) > 0
                                 then c.member_blocks
                                 else coalesce(c.profile_blocks, '{}'::text[]) end
                        ) as b
                       where case left(lower(btrim(b)), 3)
                          when 'mor' then 'Morning'
                          when 'aft' then 'Afternoon'
                          when 'eve' then 'Evening' end is not null
                  ) as blocks
              ),
              day_blocks as (
                  select
                      ed.dow,
                      case
                          -- 1. schedule {days, start_time, end_time}:
                          -- blocks from the ScheduleGrid hour rule.
                          when exists (select 1 from sched_days sd where sd.dow is not null)
                               and (c.sched ->> 'start_time') is not null
                               and (c.sched ->> 'end_time') is not null then
                              array_remove(array[
                                  case when split_part(c.sched ->> 'start_time', ':', 1)::int < 12
                                            and split_part(c.sched ->> 'end_time', ':', 1)::int > 6
                                       then 'Morning' end,
                                  case when split_part(c.sched ->> 'start_time', ':', 1)::int < 17
                                            and split_part(c.sched ->> 'end_time', ':', 1)::int > 12
                                       then 'Afternoon' end,
                                  case when split_part(c.sched ->> 'end_time', ':', 1)::int > 17
                                            or split_part(c.sched ->> 'start_time', ':', 1)::int >= 17
                                       then 'Evening' end
                              ], null)
                          -- 2. per-day grid entry for this day.
                          when exists (select 1 from grid_entries ge
                                        where ge.dow = ed.dow
                                          and cardinality(ge.blocks) > 0) then
                              (select ge.blocks from grid_entries ge
                                where ge.dow = ed.dow
                                  and cardinality(ge.blocks) > 0
                                limit 1)
                          -- 3. flat blocks for every available day.
                          when cardinality((select fb.blocks from flat_blocks fb)) > 0 then
                              (select fb.blocks from flat_blocks fb)
                          -- 4. day stated, no blocks recorded:
                          -- unrestricted.
                          else array['Morning', 'Afternoon', 'Evening']
                      end as blocks
                    from eff_days ed
                   where ed.dow is not null
              )
              select dblk.dow, unnest(dblk.blocks) as block
                from day_blocks dblk
               where dblk.blocks is not null
                 and cardinality(dblk.blocks) > 0
          ) db
    ),
    covered as (
        -- Distinct slots, never slot×block pairs: a need whose
        -- time range spans two blocks a caregiver both holds
        -- is still ONE covered need.
        select p.caregiver_id, count(distinct (s.need_id, s.dow))::int as n
          from my_slots s
          join pairs p
            on p.dow = s.dow
           and (s.blocks is null or p.block = any(s.blocks))
         group by p.caregiver_id
    ),
    -- SCHEDULE MATCH (2b of 3): the same join as `covered`,
    -- grouped by weekday instead of counted — the weekdays on
    -- which this caregiver covers at least one of the
    -- viewer's slots. Feeds the card's bubble strip only;
    -- needs_covered above is untouched by it.
    covered_days as (
        select p.caregiver_id,
               array_agg(distinct s.dow order by s.dow) as days
          from my_slots s
          join pairs p
            on p.dow = s.dow
           and (s.blocks is null or p.block = any(s.blocks))
         group by p.caregiver_id
    )
    select
        c.id, c.first_name, c.last_initial, c.neighborhood, c.avatar_url,
        c.languages, c.availability_days, c.hourly_rate, c.rate_basis_children,
        c.sessions, c.referred_by, c.degree,
        c.via_first_name, c.via_last_initial, c.miles,
        (select st.total from slot_total st),
        coalesce(cv.n, 0),
        coalesce((select sd.days from slot_days sd), '{}'::int[]),
        coalesce(cd.days, '{}'::int[])
      from cand c
      left join covered cv on cv.caregiver_id = c.id
      left join covered_days cd on cd.caregiver_id = c.id
     where c.miles is not null
       and c.miles <= radius
       and (p_language is null or exists (
                select 1 from unnest(coalesce(c.languages, '{}'::text[])) l
                 where lower(btrim(l)) = lower(btrim(p_language))))
       and (p_day is null or exists (
                select 1 from unnest(coalesce(c.availability_days, '{}'::text[])) d
                 where lower(left(btrim(d), 3)) = lower(left(btrim(p_day), 3))))
       and (p_max_rate is null
            or (c.hourly_rate is not null and c.hourly_rate <= p_max_rate))
       -- SCHEDULE MATCH: the covering filter removes rows
       -- only — the degree order below is untouched.
       and (not coalesce(p_only_covering, false) or coalesce(cv.n, 0) >= 1)
     order by c.degree asc, c.sessions desc, c.miles asc
     limit greatest(1, least(coalesce(p_limit, 30), 60));
end;
$function$;

revoke execute on function public.explore_caregivers(text, text, text, numeric, integer, boolean) from public, anon;
grant execute on function public.explore_caregivers(text, text, text, numeric, integer, boolean) to authenticated, service_role;

comment on function public.explore_caregivers(text, text, text, numeric, integer, boolean) is
    'Family Explore read (discovery pair 2026-12-03; schedule match added 2026-12-03): opted-in approved caregivers one ring out, stranger-tier columns only, ranked strictly by connection degree. needs_total / needs_covered count the VIEWER''s own open care-need slots and how many this caregiver''s availability covers (ScheduleGrid hour rule; availabilityDetailOf precedence); need_days / need_days_covered carry the same coverage grouped by weekday for the card''s day-bubble strip; p_only_covering filters to caregivers covering at least one slot without changing the ranking. Opt-in, radius, test-account separation and the direct-connection exclusion are enforced here, not in the UI.';
