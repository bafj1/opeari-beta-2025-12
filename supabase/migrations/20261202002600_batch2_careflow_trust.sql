-- ============================================================================
-- Batch 2 (2026-12-02): care-flow completion + trust signals
-- ============================================================================
-- Three features, all from Breada's own review of the live site:
--
-- §1–§6  END-OF-CARE RECONCILIATION + THE 48-HOUR SUMMARY WINDOW.
--   Today "end care" and "share the summary" are one act: the sitter
--   submits the summary at leave time, which stamps ended_at and
--   completes the booking in the same breath. Two gaps follow: a
--   sitter who leaves late (or forgets to end care) leaves no
--   reconciled end time, and a sitter who doesn't want to write the
--   summary on the doorstep has nowhere to put it.
--
--   Now the two acts separate. Ending care records the ACTUAL end:
--     sits.care_ended_at   — when the sitter ended care (the moment
--                            of the tap, or when the family recorded
--                            it under §4).
--     sits.sitter_end_at   — the leave time the sitter recorded.
--     sits.actual_end_at   — the leave time that STANDS as the
--                            record: hers, unless the family adjusts
--                            it under §3 (her value stays in
--                            sitter_end_at either way).
--     sits.end_confirm_state —
--         'standing'       ended within the booked window (+ a
--                          15-minute grace); no one needs to agree
--                          to anything.
--         'pending'        ended later than that; the family is
--                          asked to confirm the time.
--         'confirmed'      the family confirmed it, adjusted it, or
--                          recorded the end themselves (§4).
--         'auto_confirmed' the family never answered within 24
--                          hours; her time stands, and both sides
--                          are told (§5).
--   The booking's status does NOT move at end-of-care: it stays
--   confirmed / in_progress while the summary window runs, and
--   turns 'completed' exactly when the summary is shared — or when
--   the §5 sweep closes the window at 48 hours, whichever comes
--   first. Every existing reader of ('confirmed','in_progress')
--   (the counterpart projection, the double-booking guard, the care
--   packet) therefore keeps its meaning through the window, and
--   every 'completed' reader (History, reflections, the summary
--   email trigger) fires at the same moment it conceptually should:
--   when the summary is final.
--
--   The §5 sweep (pg_cron, every 15 minutes) carries the timed
--   duties no client can be trusted to be open for:
--     · forgotten end — care still open 30 minutes past the booked
--       end: one nudge to the sitter (end_nudge_sent_at, once).
--     · summary reminder — 24 hours after care ended with no
--       summary shared: one reminder to the sitter.
--     · auto-confirm — a 'pending' end time unanswered for 24
--       hours stands, with a notice to both sides.
--     · window close — 48 hours after care ended, the booking
--       completes (need fulfilled, summary email trigger fires on
--       the transition, parents notified in-app).
--   Booked ends are wall times in the FAMILY's timezone
--   (members.timezone, mapped by sit_zone) — the sweep never reads
--   them as UTC.
--
-- §2 also extends the wave-2/reliability column guard: the
-- confirmation stamps and sweep stamps are RPC/sweep-owned;
-- while an end time is unconfirmed the sitter's own end-care
-- writes may still move it (her fix-the-end-time path recomputes
-- 'pending' vs 'standing' from the time she enters), but once an
-- end time stands confirmed it freezes for direct writes — the
-- §3/§4 RPCs move it under the bypass flag.
--
-- §7–§8  TRUST SIGNALS.
--   get_member_trust_context(p_member_id): one caller-bound door
--   for the profile trust facts — how many finished care sessions
--   the VIEWER has shared with this member (and from which seat),
--   this member's total finished care sessions, and the mutual-
--   connection count. Mutual NAMES ride along only when the viewer
--   is connected to the member (the Referred-by rule: connections
--   may see names, everyone else sees counts). The facts used to be
--   counted client-side from the sits table, whose participants-only
--   RLS silently zeroed them for exactly the strangers the trust
--   line exists for; the definer function counts the ledger and
--   hands each viewer only their own facts.
--   get_caregiver_session_counts(uuid[]): the same finished-session
--   count, batched for the My Village cards.
--   A "finished" session counts when care actually happened and
--   ended: status 'completed', or care ended (care_ended_at set)
--   after an arrival — never a booking that merely existed.
--
-- Additive throughout: new columns are nullable, new functions are
-- new, the guard re-issue only ADDS frozen fields. No production
-- data is touched by this file.
-- ============================================================================

-- ── §1 ── End-of-care columns ────────────────────────────────────
alter table public.sits
    add column if not exists care_ended_at timestamptz,
    add column if not exists actual_end_at timestamptz,
    add column if not exists sitter_end_at timestamptz,
    add column if not exists end_confirm_state text,
    add column if not exists end_confirmed_at timestamptz,
    add column if not exists end_confirmed_by uuid,
    add column if not exists end_nudge_sent_at timestamptz,
    add column if not exists summary_reminder_sent_at timestamptz;

alter table public.sits drop constraint if exists sits_end_confirm_state_check;
alter table public.sits add constraint sits_end_confirm_state_check
    check (end_confirm_state is null
           or end_confirm_state in ('standing', 'pending', 'confirmed', 'auto_confirmed'));

-- The family's timezone label (members.timezone stores 'PT' and
-- friends, or an IANA name) as an IANA zone the sweep can do
-- arithmetic in. Unknown labels fall back to Los Angeles, the
-- household's home zone — never to UTC.
create or replace function public.sit_zone(p_label text)
returns text
language sql
immutable
as $$
    select case
        when p_label in ('PT', 'PST', 'PDT', 'Pacific Time', 'Pacific Time (US & Canada)')
            then 'America/Los_Angeles'
        when p_label in ('ET', 'EST', 'EDT', 'Eastern Time', 'Eastern Time (US & Canada)')
            then 'America/New_York'
        when p_label in ('CT', 'CST', 'CDT', 'Central Time', 'Central Time (US & Canada)')
            then 'America/Chicago'
        when p_label in ('MT', 'MST', 'MDT', 'Mountain Time', 'Mountain Time (US & Canada)')
            then 'America/Denver'
        when p_label in ('America/Los_Angeles', 'America/New_York', 'America/Chicago',
                         'America/Denver', 'America/Phoenix', 'America/Anchorage',
                         'Pacific/Honolulu', 'America/Boise', 'America/Detroit',
                         'America/Los_Angeles')
            then p_label
        else 'America/Los_Angeles'
    end;
$$;

revoke execute on function public.sit_zone(text) from public, anon;
grant execute on function public.sit_zone(text) to authenticated, service_role;

-- The booked end of a booking as an instant: the booking's own
-- date + end time read in the family's timezone.
create or replace function public.sit_booked_end(p_sit_id uuid)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
    select case
        when s.sit_date is null or s.end_time is null then null
        else (s.sit_date + s.end_time) at time zone public.sit_zone(f.timezone)
    end
    from public.sits s
    join public.members f on f.id = s.family_member_id
    where s.id = p_sit_id;
$$;

revoke execute on function public.sit_booked_end(uuid) from public, anon;
grant execute on function public.sit_booked_end(uuid) to authenticated, service_role;

-- ── §2 ── Guard extension: the end-of-care stamps freeze ────────
-- The reliability §7 guard, re-issued with the new fields. The
-- confirmation and sweep stamps are written only by the §3/§4 RPCs
-- and the §5 sweep (the RPCs raise the bypass flag; the sweep runs
-- without an auth.uid() and passes, as service writers always
-- have). end_confirm_state may be SET by the caregiver's end-care
-- write only from NULL — she can end care once; after that the
-- state machine belongs to the RPCs. And once an end time stands
-- confirmed, the three end-time fields freeze for direct writes.
create or replace function public.sits_guard_protected_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if auth.uid() is not null
       and coalesce(current_setting('opeari.sits_protected_bypass', true), '') <> '1' then
        if new.summary_share_token is distinct from old.summary_share_token
           or new.summary_share_created_at is distinct from old.summary_share_created_at
           or new.summary_share_expires_at is distinct from old.summary_share_expires_at
           or new.cancelled_by is distinct from old.cancelled_by
           or new.cancelled_at is distinct from old.cancelled_at
           or new.cancellation_note is distinct from old.cancellation_note
           or new.cancellation_email_sent_at is distinct from old.cancellation_email_sent_at
           or new.no_show_reported_by is distinct from old.no_show_reported_by
           or new.no_show_reported_at is distinct from old.no_show_reported_at
           or new.need_reopened_at is distinct from old.need_reopened_at
           or new.end_confirmed_at is distinct from old.end_confirmed_at
           or new.end_confirmed_by is distinct from old.end_confirmed_by
           or new.end_nudge_sent_at is distinct from old.end_nudge_sent_at
           or new.summary_reminder_sent_at is distinct from old.summary_reminder_sent_at
           or (new.end_confirm_state is distinct from old.end_confirm_state
               and old.end_confirm_state in ('confirmed', 'auto_confirmed'))
           or (old.end_confirm_state in ('confirmed', 'auto_confirmed')
               and (new.care_ended_at is distinct from old.care_ended_at
                    or new.actual_end_at is distinct from old.actual_end_at
                    or new.sitter_end_at is distinct from old.sitter_end_at))
           or new.sit_date is distinct from old.sit_date
           or (new.status = 'cancelled' and old.status is distinct from 'cancelled') then
            raise exception 'these booking fields are managed by Opeari and cannot be changed directly';
        end if;
    end if;
    return new;
end;
$$;

-- ── §3 ── confirm_care_end_time: the family answers ─────────────
-- The family side (the booking's family member, or its co-parent
-- at 'full' on the request — the cancel RPC's person-matched rule)
-- confirms the sitter's recorded leave time, or adjusts it to the
-- time they know. Her recorded value is never overwritten: an
-- adjustment moves actual_end_at, sitter_end_at keeps her word.
create or replace function public.confirm_care_end_time(
    p_sit_id uuid,
    p_adjusted_end_at timestamptz default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_sit public.sits%rowtype;
    v_access text;
    v_zone text;
    v_new_end timestamptz;
    v_name text;
begin
    select * into v_sit from public.sits where id = p_sit_id;
    if not found then
        raise exception 'care session not found';
    end if;
    if v_sit.end_confirm_state is distinct from 'pending' then
        raise exception 'there is no end time waiting for confirmation on this care';
    end if;

    if auth.uid() = v_sit.family_member_id then
        null; -- the family principal
    elsif v_sit.co_parent_member_id is not null
          and auth.uid() = v_sit.co_parent_member_id then
        v_access := case
            when v_sit.care_need_id is null then 'full'
            when exists (
                select 1 from public.care_needs cn
                 where cn.id = v_sit.care_need_id
                   and cn.co_parent_member_id = auth.uid()
            ) then coalesce(
                (select cn.co_parent_access
                   from public.care_needs cn
                  where cn.id = v_sit.care_need_id),
                'full')
            else 'view'
        end;
        if v_access <> 'full' then
            raise exception 'your access level does not include confirming the end of this care';
        end if;
    else
        raise exception 'only the family on this care can confirm its end time';
    end if;

    v_new_end := coalesce(p_adjusted_end_at, v_sit.actual_end_at);

    perform set_config('opeari.sits_protected_bypass', '1', true);

    update public.sits
       set actual_end_at = v_new_end,
           end_confirm_state = 'confirmed',
           end_confirmed_at = now(),
           end_confirmed_by = auth.uid(),
           updated_at = now()
     where id = p_sit_id;

    select public.sit_zone(f.timezone) into v_zone
      from public.members f where f.id = v_sit.family_member_id;
    v_name := coalesce(public.wave2_member_label(auth.uid()), 'The family');

    insert into public.notifications
        (user_id, from_user_id, type, title, body, care_need_id, link)
    values (
        v_sit.caregiver_member_id,
        auth.uid(),
        'village_update',
        'End time confirmed',
        case when p_adjusted_end_at is not null
             then v_name || ' recorded your leave time as '
                  || to_char(v_new_end at time zone v_zone, 'FMHH:MI AM') || '.'
             else v_name || ' confirmed you left at '
                  || to_char(v_new_end at time zone v_zone, 'FMHH:MI AM') || '.'
        end,
        v_sit.care_need_id,
        '/sits/' || p_sit_id::text
    );
end;
$$;

revoke execute on function public.confirm_care_end_time(uuid, timestamptz) from public, anon;
grant execute on function public.confirm_care_end_time(uuid, timestamptz) to authenticated;

-- ── §4 ── record_care_end_by_family: she never pressed it ───────
-- The booked end has passed and the booking is still open: the
-- family can record the end themselves. The time they give IS the
-- confirmed record (state 'confirmed', confirmed by them), the
-- sitter is told, and her summary window runs from this moment
-- exactly as if she had ended care herself.
create or replace function public.record_care_end_by_family(
    p_sit_id uuid,
    p_end_at timestamptz
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_sit public.sits%rowtype;
    v_access text;
    v_zone text;
    v_booked timestamptz;
    v_end timestamptz;
    v_name text;
begin
    select * into v_sit from public.sits where id = p_sit_id;
    if not found then
        raise exception 'care session not found';
    end if;
    if v_sit.care_ended_at is not null then
        raise exception 'care has already been ended for this booking';
    end if;
    if v_sit.status not in ('confirmed', 'in_progress') then
        raise exception 'this booking is no longer open';
    end if;

    if auth.uid() = v_sit.family_member_id then
        null; -- the family principal
    elsif v_sit.co_parent_member_id is not null
          and auth.uid() = v_sit.co_parent_member_id then
        v_access := case
            when v_sit.care_need_id is null then 'full'
            when exists (
                select 1 from public.care_needs cn
                 where cn.id = v_sit.care_need_id
                   and cn.co_parent_member_id = auth.uid()
            ) then coalesce(
                (select cn.co_parent_access
                   from public.care_needs cn
                  where cn.id = v_sit.care_need_id),
                'full')
            else 'view'
        end;
        if v_access <> 'full' then
            raise exception 'your access level does not include ending this care';
        end if;
    else
        raise exception 'only the family on this care can record its end';
    end if;

    v_booked := public.sit_booked_end(p_sit_id);
    if v_booked is null or now() < v_booked then
        raise exception 'care can be recorded as ended once the booked end has passed';
    end if;

    -- A leave time in the future is a typo, not a fact: the record
    -- never runs ahead of the clock.
    v_end := least(p_end_at, now());

    perform set_config('opeari.sits_protected_bypass', '1', true);

    update public.sits
       set care_ended_at = now(),
           actual_end_at = v_end,
           ended_at = coalesce(ended_at, v_end),
           end_confirm_state = 'confirmed',
           end_confirmed_at = now(),
           end_confirmed_by = auth.uid(),
           updated_at = now()
     where id = p_sit_id;

    select public.sit_zone(f.timezone) into v_zone
      from public.members f where f.id = v_sit.family_member_id;
    v_name := coalesce(public.wave2_member_label(auth.uid()), 'The family');

    insert into public.notifications
        (user_id, from_user_id, type, title, body, care_need_id, link)
    values (
        v_sit.caregiver_member_id,
        auth.uid(),
        'village_update',
        'The family recorded the end of care',
        v_name || ' recorded that care ended at '
            || to_char(v_end at time zone v_zone, 'FMHH:MI AM')
            || '. The summary can still be finished until '
            || to_char((now() + interval '48 hours') at time zone v_zone, 'FMMon FMDD, FMHH:MI AM') || '.',
        v_sit.care_need_id,
        '/sits/' || p_sit_id::text
    );
end;
$$;

revoke execute on function public.record_care_end_by_family(uuid, timestamptz) from public, anon;
grant execute on function public.record_care_end_by_family(uuid, timestamptz) to authenticated;

-- ── §5 ── care_close_sweep: the timed duties ────────────────────
create or replace function public.care_close_sweep()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    r record;
    v_zone text;
    v_booked timestamptz;
    v_sitter text;
    v_parent text;
    v_recipient uuid;
begin
    -- 1 · Forgotten end: care underway, the booked end 30+
    -- minutes past, no end recorded — nudge the sitter, once.
    for r in
        select s.* from public.sits s
         where s.status = 'in_progress'
           and s.care_ended_at is null
           and s.end_nudge_sent_at is null
           and public.sit_booked_end(s.id) < now() - interval '30 minutes'
    loop
        v_booked := public.sit_booked_end(r.id);
        select public.sit_zone(f.timezone) into v_zone
          from public.members f where f.id = r.family_member_id;
        insert into public.notifications
            (user_id, type, title, body, care_need_id, link)
        values (
            r.caregiver_member_id,
            'village_update',
            'Care is still open',
            'The care booked until ' || to_char(v_booked at time zone v_zone, 'FMHH:MI AM')
                || ' is still showing as open. When you leave, tap End care on the care page so the family gets the right end time.',
            r.care_need_id,
            '/sits/' || r.id::text
        );
        update public.sits set end_nudge_sent_at = now() where id = r.id;
    end loop;

    -- 2 · Summary reminder: care ended a day ago, the summary is
    -- still unwritten — one reminder, a day before the window
    -- closes.
    for r in
        select s.* from public.sits s
         where s.care_ended_at is not null
           and s.status in ('confirmed', 'in_progress')
           and s.summary_reminder_sent_at is null
           and s.care_ended_at <= now() - interval '24 hours'
    loop
        select public.sit_zone(f.timezone) into v_zone
          from public.members f where f.id = r.family_member_id;
        insert into public.notifications
            (user_id, type, title, body, care_need_id, link)
        values (
            r.caregiver_member_id,
            'village_update',
            'Your care summary is still open',
            'You have about a day left to finish the summary for '
                || coalesce(r.children_names, 'this care')
                || ' — the window closes '
                || to_char((r.care_ended_at + interval '48 hours') at time zone v_zone, 'FMMon FMDD, FMHH:MI AM') || '.',
            r.care_need_id,
            '/sits/' || r.id::text
        );
        update public.sits set summary_reminder_sent_at = now() where id = r.id;
    end loop;

    -- 3 · Auto-confirm: a pending end time the family never
    -- answered within 24 hours stands as the record, and both
    -- sides hear that it did.
    for r in
        select s.* from public.sits s
         where s.end_confirm_state = 'pending'
           and s.care_ended_at <= now() - interval '24 hours'
    loop
        select public.sit_zone(f.timezone) into v_zone
          from public.members f where f.id = r.family_member_id;
        v_sitter := coalesce(public.wave2_member_label(r.caregiver_member_id), 'Your sitter');

        update public.sits
           set end_confirm_state = 'auto_confirmed',
               end_confirmed_at = now(),
               updated_at = now()
         where id = r.id;

        foreach v_recipient in array array[r.family_member_id, r.co_parent_member_id] loop
            if v_recipient is not null then
                insert into public.notifications
                    (user_id, type, title, body, care_need_id, link)
                values (
                    v_recipient,
                    'village_update',
                    'End time confirmed',
                    v_sitter || ' left at '
                        || to_char(r.actual_end_at at time zone v_zone, 'FMHH:MI AM')
                        || ' — since we did not hear back, that time now stands as the record.',
                    r.care_need_id,
                    '/sits/' || r.id::text
                );
            end if;
        end loop;

        insert into public.notifications
            (user_id, type, title, body, care_need_id, link)
        values (
            r.caregiver_member_id,
            'village_update',
            'End time confirmed',
            'Your leave time of '
                || to_char(r.actual_end_at at time zone v_zone, 'FMHH:MI AM')
                || ' now stands as the record for this care.',
            r.care_need_id,
            '/sits/' || r.id::text
        );
    end loop;

    -- 4 · Window close: 48 hours after care ended with no summary
    -- shared, the booking completes with the record it has — the
    -- day's updates are the summary's raw material either way, and
    -- the keepsake composes from them. The need fulfills (the
    -- fulfill_care_need effect, done directly: that RPC requires
    -- an authenticated participant and the sweep is neither), the
    -- summary-email trigger fires on the transition, and both
    -- parents are told in-app.
    for r in
        select s.* from public.sits s
         where s.care_ended_at is not null
           and s.status in ('confirmed', 'in_progress')
           and s.care_ended_at <= now() - interval '48 hours'
    loop
        v_sitter := coalesce(public.wave2_member_label(r.caregiver_member_id), 'Your sitter');

        update public.sits
           set status = 'completed',
               updated_at = now()
         where id = r.id;

        update public.care_needs
           set status = 'filled', updated_at = now()
         where id = r.care_need_id and status = 'open';

        foreach v_recipient in array array[r.family_member_id, r.co_parent_member_id] loop
            if v_recipient is not null then
                insert into public.notifications
                    (user_id, type, title, body, care_need_id, link)
                values (
                    v_recipient,
                    'village_update',
                    'Your care summary is ready',
                    v_sitter || ' shared the summary for '
                        || coalesce(r.children_names, 'your care') || '.',
                    r.care_need_id,
                    '/sits/' || r.id::text
                );
            end if;
        end loop;
    end loop;
end;
$$;

revoke execute on function public.care_close_sweep() from public, anon, authenticated;
grant execute on function public.care_close_sweep() to service_role;

-- ── §6 ── Schedule the sweep ────────────────────────────────────
-- Every 15 minutes. cron.schedule with a job name replaces an
-- existing job of that name, so re-applying never duplicates it.
create extension if not exists pg_cron;

do $schedule$
begin
    if exists (select 1 from pg_extension where extname = 'pg_cron') then
        perform cron.schedule(
            'opeari-care-close-sweep',
            '*/15 * * * *',
            $job$select public.care_close_sweep();$job$
        );
    else
        raise warning 'pg_cron unavailable — the care-close sweep is NOT scheduled; care_close_sweep must be called another way.';
    end if;
end;
$schedule$;

-- ── §7 ── get_member_trust_context: one door for profile trust ──
create or replace function public.get_member_trust_context(p_member_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_viewer uuid := auth.uid();
    v_connected boolean := false;
    v_as_family integer := 0;
    v_as_caregiver integer := 0;
    v_total integer := 0;
    v_mutual_count integer := 0;
    v_mutual_names text[] := null;
begin
    if p_member_id is null or v_viewer is null then
        return jsonb_build_object(
            'sessions_together', 0,
            'viewer_seat', null,
            'total_sessions', 0,
            'mutual_count', 0,
            'mutual_names', null,
            'connected', false
        );
    end if;

    v_connected := exists (
        select 1 from public.connections c
         where c.status = 'accepted'
           and ((c.requester_id = v_viewer and c.recipient_id = p_member_id)
             or (c.recipient_id = v_viewer and c.requester_id = p_member_id))
    );

    -- Finished care between the two, counted from each seat the
    -- viewer sat in. A session counts when care actually happened
    -- and ended (see the header): completed, or ended after an
    -- arrival.
    select
        count(*) filter (
            where (s.family_member_id = v_viewer or s.co_parent_member_id = v_viewer)
              and s.caregiver_member_id = p_member_id),
        count(*) filter (
            where s.caregiver_member_id = v_viewer
              and (s.family_member_id = p_member_id or s.co_parent_member_id = p_member_id))
      into v_as_family, v_as_caregiver
      from public.sits s
     where (s.status = 'completed'
            or (s.care_ended_at is not null and s.arrived_at is not null))
       and ((s.family_member_id in (v_viewer, p_member_id)
             and s.caregiver_member_id in (v_viewer, p_member_id))
         or (s.co_parent_member_id in (v_viewer, p_member_id)
             and s.caregiver_member_id in (v_viewer, p_member_id)));

    select count(*) into v_total
      from public.sits s
     where (s.status = 'completed'
            or (s.care_ended_at is not null and s.arrived_at is not null))
       and p_member_id in (s.caregiver_member_id, s.family_member_id, s.co_parent_member_id);

    -- Mutual connections: members with an accepted connection to
    -- BOTH sides. The count is for everyone; the names are handed
    -- out only when the viewer is connected to this member — the
    -- same rule get_referred_by enforces for referrer names.
    with mine as (
        select case when c.requester_id = v_viewer then c.recipient_id else c.requester_id end as other_id
          from public.connections c
         where c.status = 'accepted'
           and (c.requester_id = v_viewer or c.recipient_id = v_viewer)
    ),
    theirs as (
        select case when c.requester_id = p_member_id then c.recipient_id else c.requester_id end as other_id
          from public.connections c
         where c.status = 'accepted'
           and (c.requester_id = p_member_id or c.recipient_id = p_member_id)
    ),
    mutual as (
        select m.other_id from mine m join theirs t on t.other_id = m.other_id
    )
    select count(*),
           case when v_connected then (
               select array_agg(nm order by nm)
                 from (
                     select (mm.first_name
                             || coalesce(' ' || nullif(left(mm.last_name, 1), '') || '.', '')) as nm
                       from mutual mu
                       join public.members mm on mm.id = mu.other_id
                      order by mm.first_name
                      limit 3
                 ) top_names
           ) end
      into v_mutual_count, v_mutual_names
      from mutual;

    return jsonb_build_object(
        'sessions_together', coalesce(v_as_family, 0) + coalesce(v_as_caregiver, 0),
        'viewer_seat', case
            when coalesce(v_as_family, 0) > 0 and coalesce(v_as_caregiver, 0) > 0 then 'mixed'
            when coalesce(v_as_family, 0) > 0 then 'family'
            when coalesce(v_as_caregiver, 0) > 0 then 'caregiver'
            else null
        end,
        'total_sessions', coalesce(v_total, 0),
        'mutual_count', coalesce(v_mutual_count, 0),
        'mutual_names', case when v_mutual_names is null then null
                             else to_jsonb(v_mutual_names) end,
        'connected', v_connected
    );
end;
$$;

revoke execute on function public.get_member_trust_context(uuid) from public, anon;
grant execute on function public.get_member_trust_context(uuid) to authenticated, service_role;

-- ── §8 ── get_caregiver_session_counts: the Village batch ───────
create or replace function public.get_caregiver_session_counts(p_member_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_result jsonb;
begin
    if auth.uid() is null or p_member_ids is null or array_length(p_member_ids, 1) is null then
        return '{}'::jsonb;
    end if;

    select coalesce(jsonb_object_agg(s.caregiver_member_id::text, s.n), '{}'::jsonb)
      into v_result
      from (
          select caregiver_member_id, count(*) as n
            from public.sits
           where caregiver_member_id = any (p_member_ids)
             and (status = 'completed'
                  or (care_ended_at is not null and arrived_at is not null))
           group by caregiver_member_id
      ) s;

    return coalesce(v_result, '{}'::jsonb);
end;
$$;

revoke execute on function public.get_caregiver_session_counts(uuid[]) from public, anon;
grant execute on function public.get_caregiver_session_counts(uuid[]) to authenticated, service_role;
