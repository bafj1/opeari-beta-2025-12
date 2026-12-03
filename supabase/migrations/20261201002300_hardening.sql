-- ════════════════════════════════════════════════════════
-- 20261201002300 — Hardening batch (2026-12-02)
--
-- GRANT / POLICY CHANGES IN THIS FILE (explicit, for the
-- weekly grant-diff probe — nothing else in this file
-- touches privileges):
--   · POLICY DROPPED: members_select_sit_counterparts on
--     public.members (the blanket counterpart read; replaced
--     by the members_counterpart view below).
--   · VIEW public.members_counterpart: REVOKE ALL from anon,
--     PUBLIC, authenticated, service_role (Supabase default
--     privileges grant ALL to the app roles at creation, so
--     the revoke must name them — verifier fix 2026-12-02);
--     GRANT SELECT to authenticated, service_role. Effective
--     ACL after apply: SELECT only for those two roles.
--   · TABLE public.retention_sweep_runs (new): REVOKE ALL
--     from anon, authenticated (operator/SQL read only).
--   · FUNCTIONS retention_past_window_families(),
--     run_retention_sweep(boolean),
--     run_scheduled_retention_sweep(): REVOKE EXECUTE from
--     PUBLIC, anon, authenticated; GRANT EXECUTE to
--     service_role only.
--   · pg_cron job 'opeari-retention-sweep' (Wednesdays
--     11:23 UTC) calling run_scheduled_retention_sweep().
--
-- §1  Counterpart data projection (adversarial audit #4, the
--     highest-harm open item). Until now the members policy
--     members_select_sit_counterparts let a booking counterpart
--     select * the other party's member row inside the sit
--     window — phone, email, street address, home notes and
--     emergency contacts — whether or not the care-day number
--     share was on; the toggle lived only in UI code. This
--     section drops that blanket policy and replaces it with
--     members_counterpart, a column-scoped view in the
--     members_preview pattern:
--       · rows: only a member who shares an in-window booking
--         with the viewer (is_sit_counterpart), never the
--         viewer's own row, never for signed-out callers;
--       · always: name, avatar, role, neighborhood, ZIP,
--         languages — the pre-acceptance tier;
--       · household packet (address, home notes, the
--         sitter-awareness checklist, approved outings,
--         emergency contacts): only while a confirmed or
--         in-progress booking is live AND the row is the
--         family's side of it (family member or co-parent);
--       · phone: only while that member's own care-day share
--         (the sits.*_number_shared_until for their seat) is
--         in the future — enforced here, in the data layer,
--         not by the UI's good behavior;
--       · email: never. No counterpart surface needs it.
--     The client reads that used the blanket policy (the care
--     page's participant rows, its notification-prefs fan-out,
--     the Messages shared-number banner, the dashboard's
--     sitter identity) now read this view.
--
-- §2  B11 retention enforcement (windows settled 2026-12-02):
--     child records are deleted 12 months after the family's
--     last care session, and care photos are deleted with the
--     session record. A family is past the window when its
--     most recent COMPLETED session is older than 12 months
--     and it has no recent or upcoming activity of any kind;
--     families with no completed session have no "last care
--     session" and are never swept, and families inside the
--     account-deletion grace are left to the purge (§4 of the
--     Round 7 migration owns them). The sweep runs on the
--     same pg_cron mechanism as the scheduled account purge:
--     a state-based, idempotent runner, a runs log, and an
--     operator notification whenever a live run removes
--     something. run_retention_sweep defaults to DRY RUN —
--     counts only, nothing deleted — and the scheduled
--     wrapper is the only armed caller.
--     Per past-window family the sweep removes: the kids
--     rows; the family's session records (their updates and
--     reactions cascade; operator reports keep their row,
--     unlinked, per their SET NULL rule); the family's care
--     needs (they carry children_display — child data); and
--     the sessions' care photos, queued into
--     storage_purge_queue exactly as the account purge
--     queues them (SQL cannot delete storage objects).
-- ════════════════════════════════════════════════════════

-- ── §1 ── The counterpart projection ─────────────────────
create or replace view public.members_counterpart as
select
    m.id,
    m.first_name,
    m.last_name,
    m.avatar_url,
    m.role,
    m.roles,
    m.neighborhood,
    m.zip_code,
    m.languages,
    m.preferred_language,
    m.privacy_show_phone,
    m.notification_prefs,
    -- Phone: only while THIS member's care-day share is live
    -- on a booking the viewer is part of. The share columns
    -- live on the booking and name the seat that shared, so
    -- the family's number answers to family_number_shared_
    -- until and the sitter's to caregiver_number_shared_until.
    case when exists (
        select 1
          from public.sits s
         where ((s.family_member_id = m.id and s.family_number_shared_until > now())
             or (s.caregiver_member_id = m.id and s.caregiver_number_shared_until > now()))
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
    ) then m.phone else null end as phone,
    -- Household packet: only for the family's side of a live
    -- (confirmed / in-progress, not yet past) booking shared
    -- with the viewer — the same live half of sit_window_active.
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.address else null end as address,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.home_type else null end as home_type,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.home_notes else null end as home_notes,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.home_terrain else null end as home_terrain,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.has_pets else null end as has_pets,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.pet_types else null end as pet_types,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.pet_notes else null end as pet_notes,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.has_stairs else null end as has_stairs,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.has_pool else null end as has_pool,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.has_steep_hill else null end as has_steep_hill,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.has_balcony_deck else null end as has_balcony_deck,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.approved_outings else null end as approved_outings,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.emergency_contact_name else null end as emergency_contact_name,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.emergency_contact_phone else null end as emergency_contact_phone,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.emergency_contact_relationship else null end as emergency_contact_relationship,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.emergency_contact_2_name else null end as emergency_contact_2_name,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.emergency_contact_2_phone else null end as emergency_contact_2_phone,
    case when exists (
        select 1
          from public.sits s
         where (s.family_member_id = m.id or s.co_parent_member_id = m.id)
           and (auth.uid() in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id))
           and s.status in ('confirmed', 'in_progress')
           and coalesce(s.sit_date, s.created_at::date) >= current_date - 1
    ) then m.emergency_contact_2_relationship else null end as emergency_contact_2_relationship
  from public.members m
 where auth.uid() is not null
   and m.id <> auth.uid()
   and public.is_sit_counterpart(m.id);

revoke all on table public.members_counterpart from anon, public, authenticated, service_role;
grant select on table public.members_counterpart to authenticated, service_role;

comment on view public.members_counterpart is
    'Hardening (audit #4): the ONLY counterpart read of the members table. Column-scoped by relationship and booking state — identity tier always, household packet only for the family side of a live booking, phone only while that member''s care-day number share is live, email never. Rows gated by is_sit_counterpart (the sit window). Replaces the blanket members_select_sit_counterparts policy.';

-- The blanket counterpart read is gone: a counterpart's
-- select * on members now returns nothing, and every client
-- surface that legitimately needs counterpart data reads
-- the projection above.
drop policy if exists members_select_sit_counterparts on public.members;

-- ── §2 ── Retention sweep ────────────────────────────────
create table if not exists public.retention_sweep_runs (
    id uuid primary key default gen_random_uuid(),
    ran_at timestamptz not null default now(),
    dry_run boolean not null default true,
    families integer not null default 0,
    kids_deleted integer not null default 0,
    sits_deleted integer not null default 0,
    sit_updates_deleted integer not null default 0,
    care_needs_deleted integer not null default 0,
    photos_queued integer not null default 0
);
alter table public.retention_sweep_runs enable row level security;
revoke all on table public.retention_sweep_runs from anon, authenticated;

comment on table public.retention_sweep_runs is
    'B11 retention: one row per sweep run (dry runs included) — counts by category, never content. Written only by run_retention_sweep; read by the operator in SQL.';

-- Who is past the window. A family qualifies when its most
-- recent completed session is more than 12 months old AND
-- nothing newer exists in any state (a returning family with
-- a fresh booking is active, not stale). Families with no
-- completed session have no "last care session" to measure
-- from and are deliberately NOT eligible; families inside
-- the deletion grace belong to the account purge; test
-- accounts are excluded (their data is fixtures, not
-- children).
create or replace function public.retention_past_window_families()
returns table (family_member_id uuid, last_session_at date)
language sql
stable
security definer
set search_path = public
as $$
    select m.id,
           max(coalesce(s.sit_date, s.created_at::date)) as last_session_at
      from public.members m
      join public.sits s
        on s.family_member_id = m.id
       and s.status = 'completed'
     where m.deletion_requested_at is null
       and not coalesce(m.is_test, false)
     group by m.id
    having max(coalesce(s.sit_date, s.created_at::date))
               < (current_date - interval '12 months')::date
       and not exists (
           select 1
             from public.sits x
            where x.family_member_id = m.id
              and (x.status in ('confirmed', 'in_progress')
                   or coalesce(x.sit_date, x.created_at::date)
                      >= (current_date - interval '12 months')::date)
       );
$$;
revoke execute on function public.retention_past_window_families() from public, anon, authenticated;
grant execute on function public.retention_past_window_families() to service_role;

create or replace function public.run_retention_sweep(p_dry_run boolean default true)
returns jsonb
language plpgsql
security definer
set search_path = public, storage
as $$
declare
    v_families uuid[];
    v_n_families integer := 0;
    v_kids integer := 0;
    v_sits integer := 0;
    v_updates integer := 0;
    v_needs integer := 0;
    v_photos integer := 0;
    v_operator_text text;
    v_operator uuid;
begin
    select coalesce(array_agg(family_member_id), '{}')
      into v_families
      from public.retention_past_window_families();
    v_n_families := coalesce(array_length(v_families, 1), 0);

    if v_n_families > 0 then
        -- Counts first (identical in dry and live runs).
        select count(*) into v_kids
          from public.kids
         where user_id = any (v_families)
            or household_id in (
                select household_id from public.household_members
                 where member_id = any (v_families));
        select count(*) into v_sits
          from public.sits where family_member_id = any (v_families);
        select count(*) into v_updates
          from public.sit_updates u
          join public.sits s on s.id = u.sit_id
         where s.family_member_id = any (v_families);
        select count(*) into v_needs
          from public.care_needs where member_id = any (v_families);
        select count(*) into v_photos
          from storage.objects o
         where o.bucket_id = 'sit-photos'
           and exists (
               select 1 from public.sits s
                where s.family_member_id = any (v_families)
                  and (o.name like s.id::text || '/%'
                       or o.name = any (
                           select u.photo_url from public.sit_updates u
                            where u.sit_id = s.id and u.photo_url is not null))
           );

        if not coalesce(p_dry_run, true) then
            -- Photos first (queue the objects; the rows that
            -- name them are about to go). SQL cannot delete
            -- storage objects — the purge queue is the path,
            -- exactly as purge_deleted_accounts does it.
            insert into public.storage_purge_queue (bucket_id, object_name, member_id)
            select o.bucket_id, o.name, s.family_member_id
              from storage.objects o
              join public.sits s
                on (o.name like s.id::text || '/%'
                    or o.name = any (
                        select u.photo_url from public.sit_updates u
                         where u.sit_id = s.id and u.photo_url is not null))
             where o.bucket_id = 'sit-photos'
               and s.family_member_id = any (v_families)
               and not exists (
                   select 1 from public.storage_purge_queue q
                    where q.bucket_id = o.bucket_id
                      and q.object_name = o.name
                      and q.done_at is null
               );

            -- Session records (updates + reactions cascade;
            -- operator reports survive unlinked by design).
            delete from public.sits
             where family_member_id = any (v_families);
            -- Care needs carry children_display — child data.
            delete from public.care_needs
             where member_id = any (v_families);
            -- The child records themselves (filed under
            -- either parent's user id, or the household).
            delete from public.kids
             where user_id = any (v_families)
                or household_id in (
                    select household_id from public.household_members
                     where member_id = any (v_families));
        end if;
    end if;

    insert into public.retention_sweep_runs
        (dry_run, families, kids_deleted, sits_deleted, sit_updates_deleted, care_needs_deleted, photos_queued)
    values
        (coalesce(p_dry_run, true), v_n_families,
         case when coalesce(p_dry_run, true) then 0 else v_kids end,
         case when coalesce(p_dry_run, true) then 0 else v_sits end,
         case when coalesce(p_dry_run, true) then 0 else v_updates end,
         case when coalesce(p_dry_run, true) then 0 else v_needs end,
         case when coalesce(p_dry_run, true) then 0 else v_photos end);

    -- A live run that removed something tells the operator —
    -- the same shape as the scheduled purge's notification.
    if not coalesce(p_dry_run, true)
       and (v_kids + v_sits + v_needs + v_photos) > 0 then
        begin
            select value into v_operator_text
              from public.private_config where key = 'operator_member_id';
            if v_operator_text is not null
               and v_operator_text ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
                v_operator := v_operator_text::uuid;
                insert into public.notifications
                    (user_id, from_user_id, type, title, body, care_need_id, link)
                values (
                    v_operator,
                    null,
                    'village_update',
                    'Scheduled retention sweep completed',
                    'The retention sweep removed child records for '
                        || v_n_families::text || ' famil'
                        || case when v_n_families = 1 then 'y' else 'ies' end
                        || ' whose last care session was over 12 months ago: '
                        || v_kids::text || ' child record' || case when v_kids = 1 then '' else 's' end
                        || ', ' || v_sits::text || ' session record' || case when v_sits = 1 then '' else 's' end
                        || ', and ' || v_photos::text || ' care photo' || case when v_photos = 1 then '' else 's' end
                        || ' queued for removal.',
                    null,
                    '/admin-waitlist'
                );
            end if;
        exception when others then
            raise warning 'retention-sweep notice failed: %', sqlerrm;
        end;
    end if;

    return jsonb_build_object(
        'dry_run', coalesce(p_dry_run, true),
        'families_past_window', v_n_families,
        'kids', v_kids,
        'sits', v_sits,
        'sit_updates', v_updates,
        'care_needs', v_needs,
        'photos', v_photos
    );
end;
$$;
revoke execute on function public.run_retention_sweep(boolean) from public, anon, authenticated;
grant execute on function public.run_retention_sweep(boolean) to service_role;

-- The armed caller, mirroring run_scheduled_account_purge:
-- state-based and idempotent, so a missed run (a paused
-- project) heals itself at the next one — eligibility is
-- computed from session dates, never from a schedule having
-- fired.
create or replace function public.run_scheduled_retention_sweep()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
    return public.run_retention_sweep(false);
end;
$$;
revoke execute on function public.run_scheduled_retention_sweep() from public, anon, authenticated;
grant execute on function public.run_scheduled_retention_sweep() to service_role;

-- pg_cron does the calling: Wednesdays 11:23 UTC (early
-- morning in Los Angeles, offset from Monday's account
-- purge). cron.schedule with a job name replaces an
-- existing job of that name, so re-applying never
-- duplicates the schedule. If the extension is somehow
-- absent the migration still lands — the DO block skips
-- the schedule and the report flags it.
create extension if not exists pg_cron;

do $schedule$
begin
    if exists (select 1 from pg_extension where extname = 'pg_cron') then
        perform cron.schedule(
            'opeari-retention-sweep',
            '23 11 * * 3',
            $job$select public.run_scheduled_retention_sweep();$job$
        );
    else
        raise warning 'pg_cron unavailable — the retention sweep is NOT scheduled; run_scheduled_retention_sweep must be called another way.';
    end if;
end;
$schedule$;
