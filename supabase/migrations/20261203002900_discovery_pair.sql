-- ════════════════════════════════════════════════════════
-- 20261203002900 — Discovery pair, built DARK (2026-12-03)
--
-- GRANT / POLICY CHANGES IN THIS FILE (explicit, for the
-- weekly grant-diff probe):
--   · TABLE public.feature_flags (new): REVOKE ALL from
--     PUBLIC, anon, authenticated; GRANT ALL to service_role
--     only. Clients never read the table — they call
--     feature_enabled(), which answers booleans only.
--   · FUNCTION public.feature_enabled(text): REVOKE EXECUTE
--     from PUBLIC, anon; GRANT EXECUTE to authenticated,
--     service_role.
--   · FUNCTION public.explore_caregivers(text, text, text,
--     numeric, integer): REVOKE EXECUTE from PUBLIC, anon;
--     GRANT EXECUTE to authenticated, service_role.
--   · FUNCTIONS public.get_caregiver_opportunities_v0(int)
--     and public.get_opportunity_cards(): DROPPED. Both read
--     the retired public.care_requests table (dropped when
--     care_needs replaced it), so every call errors; no
--     client code references either. The live opportunities
--     data path is community_need_previews() — this build
--     reuses it rather than reviving a parallel reader.
--
-- §1  Feature flags. The pair ships dark: both flags are
--     inserted DISABLED. Activation is an operator SQL
--     update (see the note column on each row) — never a
--     client write. feature_enabled() fails closed: signed
--     out, unknown key, or missing row all answer false.
--
-- §2  explore_caregivers(): the family Explore read, one
--     ring out. The privacy rules are enforced HERE, in the
--     data layer, never by the UI:
--       · only caregivers who OPTED IN
--         (privacy_appear_in_search = true — discovery
--         defaults off, settled 2026-12-01);
--       · only approved caregivers (is_approved_caregiver);
--       · never the viewer, never the viewer's own
--         connections (tier 1 lives in My Village — Explore
--         is the ring beyond it);
--       · test accounts see only test accounts and the
--         reverse, exactly as community_need_previews does;
--       · inside the kind-aware radius (10 mi babysitting /
--         20 mi nanny) from the viewer's ZIP; a viewer with
--         no ZIP on file gets no rows (distance cannot be
--         established);
--       · columns are the settled stranger tier only: first
--         name + last initial, neighborhood (and only when
--         the caregiver shows her location), avatar,
--         languages, availability days, rate WITH its basis,
--         finished-session count, referral count in count
--         form (get_referred_by's count — names stay behind
--         that RPC's own connection gate), and, for a
--         friend-of-a-friend, the mutual connection's name
--         in the same label form community previews use.
--         No last names, no email, no phone, no address,
--         no ZIP.
--     Ranking is by connection degree, strictly (the
--     readiness plan's one rule): degree 1 = booked or
--     endorsed by one of the viewer's own connections;
--     degree 2 = referred or endorsed into the platform by
--     anyone; degree 3 = opted-in in radius with no
--     connection path. Within a degree: more finished
--     sessions first, then nearest.
--     Filters are the concierge signals: language,
--     availability day, kind (which sets the radius), and
--     a rate ceiling.
-- ════════════════════════════════════════════════════════

-- ── §1 ── Feature flags ──────────────────────────────────
create table if not exists public.feature_flags (
    key        text primary key,
    enabled    boolean not null default false,
    note       text,
    updated_at timestamptz not null default now()
);

revoke all on table public.feature_flags from public, anon, authenticated;
grant all on table public.feature_flags to service_role;

insert into public.feature_flags (key, enabled, note) values
    ('sitter_opportunities', false,
     'Sitter Opportunities tab (/opportunities). Activate: update public.feature_flags set enabled = true, updated_at = now() where key = ''sitter_opportunities'';'),
    ('family_explore', false,
     'Family Explore (/discover, /matches). Per-neighborhood activation is a later decision (density gate); this flag is the global switch. Activate: update public.feature_flags set enabled = true, updated_at = now() where key = ''family_explore'';')
on conflict (key) do nothing;

create or replace function public.feature_enabled(p_key text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
    select case
        when auth.uid() is null then false
        else coalesce(
            (select f.enabled from public.feature_flags f where f.key = p_key),
            false)
    end;
$function$;

revoke execute on function public.feature_enabled(text) from public, anon;
grant execute on function public.feature_enabled(text) to authenticated, service_role;

comment on function public.feature_enabled(text) is
    'Discovery pair (2026-12-03): answers a product feature flag for the signed-in caller. Fails closed — signed out, unknown key, or missing row all answer false. The flags table itself is service-role only.';

-- ── §2 ── Explore: caregivers one ring out ───────────────
create or replace function public.explore_caregivers(
    p_language text default null,
    p_day      text default null,
    p_kind     text default null,
    p_max_rate numeric default null,
    p_limit    integer default 30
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
    distance_miles      double precision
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
            case when via_m.id is null then null else left(via_m.last_name, 1) end as via_last_initial
          from public.members cg
          left join public.caregiver_profiles cp on cp.user_id = cg.id
          left join public.members via_m
            on public.mutual_connection(me, cg.id) = via_m.id
         where cg.id <> me
           and public.is_approved_caregiver(cg.id)
           and coalesce(cg.privacy_appear_in_search, false)
           and coalesce(cg.is_test, false) = me_is_test
           and public.connection_tier(me, cg.id) <> 1
    )
    select
        c.id, c.first_name, c.last_initial, c.neighborhood, c.avatar_url,
        c.languages, c.availability_days, c.hourly_rate, c.rate_basis_children,
        c.sessions, c.referred_by, c.degree,
        c.via_first_name, c.via_last_initial, c.miles
      from cand c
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
     order by c.degree asc, c.sessions desc, c.miles asc
     limit greatest(1, least(coalesce(p_limit, 30), 60));
end;
$function$;

revoke execute on function public.explore_caregivers(text, text, text, numeric, integer) from public, anon;
grant execute on function public.explore_caregivers(text, text, text, numeric, integer) to authenticated, service_role;

comment on function public.explore_caregivers(text, text, text, numeric, integer) is
    'Discovery pair (2026-12-03): family Explore read — opted-in approved caregivers one ring out, stranger-tier columns only, ranked strictly by connection degree. Opt-in, radius, test-account separation and the direct-connection exclusion are enforced here, not in the UI.';

-- ── §3 ── Retire the dead opportunity readers ────────────
-- Both read public.care_requests, dropped when care_needs
-- replaced it; every call errors and no client references
-- either. community_need_previews() is the one live
-- opportunities data path (the sitter tab reuses it).
drop function if exists public.get_caregiver_opportunities_v0(integer);
drop function if exists public.get_opportunity_cards();
