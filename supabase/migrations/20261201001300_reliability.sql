-- ============================================================================
-- Reliability build (2026-12-01): strikes ledger, sitter-cancel /
-- no-show auto-reopen, and the concierge alert (G-I)
-- ============================================================================
-- From the Dec 1 settled cancellation policy and the round 2
-- worst-day gap G-I. Wave 2 put cancellation and no-show ON the
-- record (cancelled_by/at/note, no_show_reported_by/at on sits) and
-- Build #10 made those paths notify everyone on the booking. This
-- build is what the record is FOR:
--
--   1. THE LEDGER IS DERIVED, not written. reliability_events()
--      reads the sits history and names four event kinds —
--      sitter_cancel, sitter_no_show, family_late_cancel,
--      family_no_show — with the double-count guards spelled out in
--      §2. reliability_counts() rolls them into 90-day counts.
--      A view/RPC over the booking record was chosen over an events
--      table written by the cancel/no-show paths: the sits row is
--      already the single source of truth (frozen columns, wave 2
--      §6), a second write could drift from it, and the derivation
--      covers bookings that predate this build for free.
--
--   2. THRESHOLDS FLAG, NEVER PUNISH. Sitter strikes (cancels +
--      no-shows — both leave a family without care) at 3 in 90 days,
--      family events (late cancels + no-shows) at 5, open a row in
--      member_review_flags. Suspension is Breada's tap in the admin
--      surface (resolve-reliability function); the only automatic
--      consequences are the flag, her alert, and the reopen below.
--      A 'suspended' flag is also the one enforcement hook:
--      is_approved_caregiver() (§8) stops returning true for a
--      suspended sitter, so she leaves community discovery.
--
--   3. AUTO-REOPEN. When a sitter cancels or is reported a no-show
--      and the booking's care window has not fully passed, the need
--      reopens to its prior audience: the SAME care_needs row gets
--      the Build #6 freshness bump (reposted_at) plus a reopened_at
--      receipt stamp — never a duplicate post. The family is told
--      plainly, in-app, by the followup trigger (§5). If the window
--      has passed, nothing reopens; the record and the strike are
--      what remain.
--
--   4. CONCIERGE ALERT. Breada is alerted at each sitter strike,
--      at any threshold crossing, and when a reopen fires — in-app
--      (a notification to her member row) and by email (the build
--      #41 / wave 2 pg_net pattern into send-concierge-alert). The
--      operator is CONFIG, not code: private_config
--      'operator_member_id'. Unset config skips quietly, exactly
--      like the urgent/cancellation hooks.
--
--   5. STRIKE INTEGRITY. The no-show columns join the wave 2 §6
--      guard's frozen list (§6), and report_care_no_show is
--      re-issued raising the bypass flag (§7) — until now the
--      blanket caregiver UPDATE policy could forge a no-show report
--      (and with it, a strike on the other side).
--
-- Out-of-band config this build adds (insert into private_config /
-- Netlify env at ship time, following the urgent/cancellation
-- pattern — every hook skips quietly until configured):
--   private_config: operator_member_id = <Breada's member uuid>
--   private_config: concierge_alert_function_url
--                   = https://opeari.com/.netlify/functions/send-concierge-alert
--   private_config: concierge_alert_secret=<redacted>
--   Netlify env:    CONCIERGE_ALERT_SECRET=<redacted>
--
-- FILE ONLY, like every Dec 1 build: applied at ship time; every
-- client surface in the companion change fails soft until it lands.
-- ============================================================================

-- ── 1 ── Receipt stamps ──────────────────────────────────────────
alter table public.sits
    add column if not exists need_reopened_at timestamptz;

comment on column public.sits.need_reopened_at is
    'Reliability build: stamped by the followup trigger when this booking''s sitter cancel / no-show reopened its care need. Null when no reopen happened (family-side events, or the care window had already passed).';

alter table public.care_needs
    add column if not exists reopened_at timestamptz;

comment on column public.care_needs.reopened_at is
    'Reliability build: the last time this need auto-reopened after a sitter cancel / no-show (the trigger also bumps reposted_at, the Build #6 freshness term). Distinct from an owner repost.';

-- ── 2 ── The ledger: events derived from the booking record ──────
-- One row per reliability event. The attribution rules:
--   * Who acted is who the record names — cancelled_by for cancels,
--     the OTHER side for no-shows (a no-show is reported by the side
--     who was stood up; the event lands on the side who didn't come).
--   * A family-side cancel counts only when it was LATE (inside 24
--     hours of the scheduled start, read in America/Los_Angeles —
--     the product's home timezone, as in report_care_no_show). An
--     early family cancel is not an event at all.
--   * No double-counting a dead booking: if the family had already
--     reported the sitter's no-show, the sitter's later cancel of
--     that same booking is not a second event (the no-show stands);
--     symmetrically, a family cancel after the sitter reported the
--     family's no-show is not a late cancel (the no-show stands).
--   * A co-parent's cancel lands on the family member of record —
--     the family is the member whose standing the policy counts.
create or replace function public.reliability_events(p_member_id uuid)
returns table (event_kind text, sit_id uuid, occurred_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
    select 'sitter_cancel', s.id, s.cancelled_at
      from public.sits s
     where s.caregiver_member_id = p_member_id
       and s.status = 'cancelled'
       and s.cancelled_by = s.caregiver_member_id
       and s.cancelled_at is not null
       and not (s.no_show_reported_by in (s.family_member_id, s.co_parent_member_id)
                and s.no_show_reported_at is not null
                and s.no_show_reported_at <= s.cancelled_at)
    union all
    select 'sitter_no_show', s.id, s.no_show_reported_at
      from public.sits s
     where s.caregiver_member_id = p_member_id
       and s.no_show_reported_by is not null
       and s.no_show_reported_by in (s.family_member_id, s.co_parent_member_id)
    union all
    select 'family_late_cancel', s.id, s.cancelled_at
      from public.sits s
     where s.family_member_id = p_member_id
       and s.status = 'cancelled'
       and s.cancelled_by in (s.family_member_id, s.co_parent_member_id)
       and s.cancelled_at is not null
       and (s.cancelled_at at time zone 'America/Los_Angeles')
           > (s.sit_date + coalesce(s.start_time, time '09:00')) - interval '24 hours'
       and not (s.no_show_reported_by = s.caregiver_member_id
                and s.no_show_reported_at is not null
                and s.no_show_reported_at <= s.cancelled_at)
    union all
    select 'family_no_show', s.id, s.no_show_reported_at
      from public.sits s
     where s.family_member_id = p_member_id
       and s.no_show_reported_by is not null
       and s.no_show_reported_by = s.caregiver_member_id
$$;
revoke execute on function public.reliability_events(uuid) from public, anon, authenticated;
grant execute on function public.reliability_events(uuid) to service_role;

comment on function public.reliability_events(uuid) is
    'Reliability build: the strikes ledger, derived from sits history. Service-role only (admin + alert functions); members read their own standing through get_my_reliability().';

-- ── 3 ── Rolling 90-day counts ───────────────────────────────────
create or replace function public.reliability_counts(p_member_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_sc int := 0;
    v_sn int := 0;
    v_fl int := 0;
    v_fn int := 0;
    v_last timestamptz;
begin
    select count(*) filter (where e.event_kind = 'sitter_cancel'),
           count(*) filter (where e.event_kind = 'sitter_no_show'),
           count(*) filter (where e.event_kind = 'family_late_cancel'),
           count(*) filter (where e.event_kind = 'family_no_show'),
           max(e.occurred_at)
      into v_sc, v_sn, v_fl, v_fn, v_last
      from public.reliability_events(p_member_id) e
     where e.occurred_at >= now() - interval '90 days';

    return jsonb_build_object(
        'window_days', 90,
        'sitter', jsonb_build_object(
            'cancels', coalesce(v_sc, 0),
            'no_shows', coalesce(v_sn, 0),
            'total', coalesce(v_sc, 0) + coalesce(v_sn, 0),
            'threshold', 3),
        'family', jsonb_build_object(
            'late_cancels', coalesce(v_fl, 0),
            'no_shows', coalesce(v_fn, 0),
            'total', coalesce(v_fl, 0) + coalesce(v_fn, 0),
            'threshold', 5),
        'last_event_at', v_last
    );
end;
$$;
revoke execute on function public.reliability_counts(uuid) from public, anon, authenticated;
grant execute on function public.reliability_counts(uuid) to service_role;

-- ── 4 ── Review flags: the threshold's durable record ────────────
-- Written only by the followup trigger (§5) and resolved only by
-- Breada through the secret-gated resolve-reliability function.
-- RLS on with no client policies (the member_approvals pattern):
-- nobody reads or writes this table through the app roles; a
-- member's own state reaches them only as the derived state string
-- in get_my_reliability().
create table if not exists public.member_review_flags (
    id uuid primary key default gen_random_uuid(),
    member_id uuid not null references public.members(id) on delete cascade,
    reason text not null
        check (reason in ('sitter_reliability', 'family_reliability')),
    event_count integer not null,
    status text not null default 'open'
        check (status in ('open', 'reviewed', 'suspended')),
    resolution_note text,
    created_at timestamptz not null default now(),
    resolved_at timestamptz
);

-- One open flag per member per reason: a second crossing while a
-- flag is already open must not stack duplicates in her queue.
create unique index if not exists member_review_flags_one_open
    on public.member_review_flags (member_id, reason)
    where status = 'open';
create index if not exists member_review_flags_member_idx
    on public.member_review_flags (member_id);

alter table public.member_review_flags enable row level security;
revoke all on table public.member_review_flags from anon, authenticated;

comment on table public.member_review_flags is
    'Reliability build: threshold crossings (sitter 3 events / family 5 events in 90 days) as a review queue for Breada. open = awaiting her review; reviewed = she looked and closed it; suspended = her tap suspended the sitter (the state is_approved_caregiver reads).';

-- The alert email's claim log: send-concierge-alert inserts a row
-- before sending and skips on conflict, so a re-invoked hook can
-- never double-email the operator about the same fact.
create table if not exists public.concierge_alert_log (
    id uuid primary key default gen_random_uuid(),
    sit_id uuid references public.sits(id) on delete set null,
    kind text not null,
    subject_member_id uuid references public.members(id) on delete set null,
    created_at timestamptz not null default now(),
    unique (sit_id, kind, subject_member_id)
);

alter table public.concierge_alert_log enable row level security;
revoke all on table public.concierge_alert_log from anon, authenticated;

-- ── 5 ── A member's own standing ─────────────────────────────────
-- The ONLY client path to reliability data: your own counts and
-- your own review state, nothing about anyone else, no event list.
create or replace function public.get_my_reliability()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_sitter_state text := 'ok';
    v_family_state text := 'ok';
begin
    if v_uid is null then
        return null;
    end if;

    if exists (select 1 from public.member_review_flags f
                where f.member_id = v_uid
                  and f.reason = 'sitter_reliability'
                  and f.status = 'suspended') then
        v_sitter_state := 'suspended';
    elsif exists (select 1 from public.member_review_flags f
                   where f.member_id = v_uid
                     and f.reason = 'sitter_reliability'
                     and f.status = 'open') then
        v_sitter_state := 'review';
    end if;

    if exists (select 1 from public.member_review_flags f
                where f.member_id = v_uid
                  and f.reason = 'family_reliability'
                  and f.status = 'open') then
        v_family_state := 'review';
    end if;

    return public.reliability_counts(v_uid) || jsonb_build_object(
        'sitter_state', v_sitter_state,
        'family_state', v_family_state
    );
end;
$$;
revoke execute on function public.get_my_reliability() from public, anon;
grant execute on function public.get_my_reliability() to authenticated;

-- ── 6 ── The followup trigger: reopen + flag + concierge alert ───
-- Hangs off the two transitions that create reliability events, so
-- it fires however the booking got there (the wave 2 §5
-- philosophy). Everything here runs in the event's own transaction:
-- the reopen, the flag and the in-app notices are data, and a
-- cancellation must never half-land. The email hook is the one
-- exception — exception-guarded like fire_cancellation_email, so a
-- mail-side failure can never block the record.
create or replace function public.sits_reliability_followup()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
declare
    v_event text;
    v_subject uuid;
    v_reason text;
    v_counts_key text;
    v_threshold int;
    v_actor uuid;
    v_reopened boolean := false;
    v_crossed boolean := false;
    v_counts jsonb;
    v_total int := 0;
    v_need public.care_needs%rowtype;
    v_now_local timestamp := (now() at time zone 'America/Los_Angeles');
    v_when text;
    v_subject_label text;
    v_family_label text;
    v_audience text;
    v_recipient uuid;
    v_alert_kind text;
    v_operator_text text;
    v_operator uuid;
    v_url text;
    v_secret text;
    v_title text;
    v_body text;
begin
    -- ── What just happened? (mirrors reliability_events §2) ──────
    if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
        v_actor := new.cancelled_by;
        if new.cancelled_by = new.caregiver_member_id then
            if not (new.no_show_reported_by in (new.family_member_id, new.co_parent_member_id)
                    and new.no_show_reported_at is not null
                    and new.no_show_reported_at <= new.cancelled_at) then
                v_event := 'sitter_cancel';
                v_subject := new.caregiver_member_id;
                v_reason := 'sitter_reliability';
                v_counts_key := 'sitter';
                v_threshold := 3;
            end if;
        elsif new.cancelled_by in (new.family_member_id, new.co_parent_member_id) then
            if (new.cancelled_at at time zone 'America/Los_Angeles')
                 > (new.sit_date + coalesce(new.start_time, time '09:00')) - interval '24 hours'
               and not (new.no_show_reported_by = new.caregiver_member_id
                        and new.no_show_reported_at is not null
                        and new.no_show_reported_at <= new.cancelled_at) then
                v_event := 'family_late_cancel';
                v_subject := new.family_member_id;
                v_reason := 'family_reliability';
                v_counts_key := 'family';
                v_threshold := 5;
            end if;
        end if;
    elsif new.no_show_reported_at is not null and old.no_show_reported_at is null then
        v_actor := new.no_show_reported_by;
        if new.no_show_reported_by in (new.family_member_id, new.co_parent_member_id) then
            v_event := 'sitter_no_show';
            v_subject := new.caregiver_member_id;
            v_reason := 'sitter_reliability';
            v_counts_key := 'sitter';
            v_threshold := 3;
        elsif new.no_show_reported_by = new.caregiver_member_id then
            v_event := 'family_no_show';
            v_subject := new.family_member_id;
            v_reason := 'family_reliability';
            v_counts_key := 'family';
            v_threshold := 5;
        end if;
    end if;

    -- A transition the ledger doesn't count (an early family cancel,
    -- a cancel of an already-no-showed booking) changes nothing here.
    if v_event is null then
        return new;
    end if;

    v_when := to_char(new.sit_date, 'Dy, Mon FMDD');
    v_subject_label := coalesce(public.wave2_member_label(v_subject), 'A member');
    v_family_label := coalesce(public.wave2_member_label(new.family_member_id), 'A family');

    -- ── Auto-reopen: sitter-side events, window not yet passed ───
    if v_event in ('sitter_cancel', 'sitter_no_show')
       and new.care_need_id is not null
       and (new.sit_date + coalesce(new.end_time, new.start_time, time '23:59'))
           > v_now_local then
        select * into v_need from public.care_needs where id = new.care_need_id;
        if found and v_need.status = 'open'
           and v_need.is_active is distinct from false then
            update public.care_needs
               set reposted_at = now(),
                   reopened_at = now(),
                   updated_at = now()
             where id = v_need.id;

            -- The receipt stamp on the booking (a §7 frozen column —
            -- this trigger is one of its owning paths).
            perform set_config('opeari.sits_protected_bypass', '1', true);
            update public.sits
               set need_reopened_at = now()
             where id = new.id;

            v_reopened := true;
            v_audience := case when v_need.visibility = 'community'
                               then 'your caregivers and the community'
                               else 'your caregivers' end;

            -- Tell the family plainly: what happened, that the need
            -- is live again, and that Breada has been alerted.
            foreach v_recipient in array array[new.family_member_id, new.co_parent_member_id] loop
                if v_recipient is not null then
                    insert into public.notifications
                        (user_id, from_user_id, type, title, body, care_need_id, link)
                    values (
                        v_recipient,
                        v_actor,
                        'village_update',
                        'Your childcare need is live again',
                        case when v_event = 'sitter_cancel'
                             then v_subject_label || ' cancelled the care on ' || v_when
                                  || '. Your need is live again for ' || v_audience
                                  || ', and Breada has been alerted.'
                             else v_subject_label || ' did not arrive for the care on ' || v_when
                                  || '. Your need is live again for ' || v_audience
                                  || ', and Breada has been alerted.'
                        end,
                        new.care_need_id,
                        '/care-needs#need-' || new.care_need_id::text
                    );
                end if;
            end loop;
        end if;
    end if;

    -- ── Flag on threshold crossing ───────────────────────────────
    v_counts := public.reliability_counts(v_subject);
    v_total := coalesce((v_counts -> v_counts_key ->> 'total')::int, 0);

    if v_total >= v_threshold
       and not exists (select 1 from public.member_review_flags f
                        where f.member_id = v_subject
                          and f.reason = v_reason
                          and f.status in ('open', 'suspended')) then
        insert into public.member_review_flags (member_id, reason, event_count)
        values (v_subject, v_reason, v_total);
        v_crossed := true;
    end if;

    -- ── Concierge alert ──────────────────────────────────────────
    -- At each sitter strike, at any crossing, and (inside the
    -- sitter-strike alerts) whenever a reopen fired. One alert per
    -- transition, carrying every fact that transition produced.
    v_alert_kind := case
        when v_event in ('sitter_cancel', 'sitter_no_show') then v_event
        when v_crossed then 'threshold_crossing'
        else null
    end;

    if v_alert_kind is not null then
        -- In-app: a notification on Breada's own member row.
        select value into v_operator_text
          from public.private_config where key = 'operator_member_id';
        if v_operator_text is not null
           and v_operator_text ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
            v_operator := v_operator_text::uuid;

            if v_alert_kind = 'sitter_cancel' then
                v_title := 'Sitter cancelled upcoming care';
                v_body := v_subject_label || ' cancelled the care for ' || v_family_label
                    || ' on ' || v_when || '. That is event ' || v_total || ' of ' || v_threshold
                    || ' in the last 90 days.'
                    || case when v_reopened then ' The need reopened automatically.' else '' end
                    || case when v_crossed then ' Threshold reached — flagged for your review.' else '' end;
            elsif v_alert_kind = 'sitter_no_show' then
                v_title := 'Sitter no-show noted';
                v_body := v_subject_label || ' was reported as a no-show for ' || v_family_label
                    || '''s care on ' || v_when || '. That is event ' || v_total || ' of ' || v_threshold
                    || ' in the last 90 days.'
                    || case when v_reopened then ' The need reopened automatically.' else '' end
                    || case when v_crossed then ' Threshold reached — flagged for your review.' else '' end;
            else
                v_title := 'Reliability review needed';
                v_body := v_subject_label || ' reached ' || v_total
                    || ' family reliability events in the last 90 days (late cancellations and no-shows)'
                    || ' — flagged for your review.';
            end if;

            insert into public.notifications
                (user_id, from_user_id, type, title, body, care_need_id, link)
            values (
                v_operator,
                v_actor,
                'village_update',
                v_title,
                v_body,
                new.care_need_id,
                '/sits/' || new.id::text
            );
        end if;

        -- Email: the pg_net hook, warn-and-skip when unconfigured,
        -- exception-guarded so mail can never block the record.
        begin
            select value into v_url
              from public.private_config where key = 'concierge_alert_function_url';
            select value into v_secret
              from public.private_config where key = 'concierge_alert_secret';
            if v_url is null or v_secret is null then
                raise warning 'reliability: concierge alert config missing - skipping email for booking %', new.id;
            else
                perform net.http_post(
                    url := v_url,
                    body := jsonb_build_object(
                        'sitId', new.id,
                        'kind', v_alert_kind,
                        'subjectMemberId', v_subject,
                        'reopened', v_reopened,
                        'crossed', v_crossed
                    ),
                    headers := jsonb_build_object(
                        'Content-Type', 'application/json',
                        'x-internal-secret', v_secret
                    ),
                    timeout_milliseconds := 15000
                );
            end if;
        exception when others then
            raise warning 'reliability: concierge alert hook failed for booking %: %', new.id, sqlerrm;
        end;
    end if;

    return new;
end;
$$;

drop trigger if exists sits_reliability_followup on public.sits;
create trigger sits_reliability_followup
    after update on public.sits
    for each row
    when ((new.status = 'cancelled' and old.status is distinct from 'cancelled')
          or (new.no_show_reported_at is not null and old.no_show_reported_at is null))
    execute function public.sits_reliability_followup();

-- ── 7 ── Guard extension: the no-show + reopen stamps freeze ─────
-- Wave 2 §6's guard, re-issued with three more frozen columns:
-- no_show_reported_by / no_show_reported_at (a forged report would
-- mint a strike on the other side — the ledger in §2 reads exactly
-- these fields) and need_reopened_at (the §6 receipt stamp). The
-- owning paths raise the bypass flag: cancel_care_booking already
-- does; report_care_no_show is re-issued in §8 doing the same; the
-- followup trigger does for its stamp. Service-role writers carry
-- no auth.uid() and pass, as before.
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
           or new.sit_date is distinct from old.sit_date
           or (new.status = 'cancelled' and old.status is distinct from 'cancelled') then
            raise exception 'these booking fields are managed by Opeari and cannot be changed directly';
        end if;
    end if;
    return new;
end;
$$;

-- ── 8 ── report_care_no_show: raise the bypass flag ──────────────
-- Build #10's body, unchanged but for the set_config line its
-- update now needs under the §7 guard.
create or replace function public.report_care_no_show(
    p_sit_id uuid
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_sit public.sits%rowtype;
    v_access text;
    v_name text;
    v_when text;
    v_recipient uuid;
    v_recipients uuid[];
begin
    select * into v_sit from public.sits where id = p_sit_id;
    if not found then
        raise exception 'care session not found';
    end if;

    if auth.uid() = v_sit.caregiver_member_id
       or auth.uid() = v_sit.family_member_id then
        null; -- a principal on the booking
    elsif v_sit.co_parent_member_id is not null
          and auth.uid() = v_sit.co_parent_member_id then
        -- Build #10: same person-matched level rule as cancel.
        v_access := case
            when v_sit.care_need_id is null then 'full'
            when exists (
                select 1 from public.care_needs cn
                 where cn.id = v_sit.care_need_id
                   and cn.co_parent_member_id = auth.uid()
            ) then (
                select cn.co_parent_access
                  from public.care_needs cn
                 where cn.id = v_sit.care_need_id
            )
            else 'view'
        end;
        if v_access <> 'full' then
            raise exception 'your access level does not include reporting this';
        end if;
    else
        raise exception 'only someone on this care can report a no-show';
    end if;

    if v_sit.no_show_reported_at is not null then
        return; -- already recorded — the first report stands
    end if;
    if v_sit.status <> 'confirmed' or v_sit.arrived_at is not null then
        raise exception 'a no-show can only be noted on a booking that never started';
    end if;
    if (v_sit.sit_date + coalesce(v_sit.start_time, time '09:00'))
         > (now() at time zone 'America/Los_Angeles') then
        raise exception 'care has not started yet';
    end if;

    -- §7's column guard lets this RPC — and only paths that raise
    -- this transaction-local flag — move the no-show fields.
    perform set_config('opeari.sits_protected_bypass', '1', true);

    update public.sits
       set no_show_reported_by = auth.uid(),
           no_show_reported_at = now(),
           updated_at = now()
     where id = p_sit_id;

    -- Build #10: everyone else on the booking is told, as with a
    -- cancellation — the owner hears about a no-show note on their
    -- own booking whoever wrote it.
    v_name := coalesce(public.wave2_member_label(auth.uid()), 'Someone on this care');
    v_when := to_char(v_sit.sit_date, 'Dy, Mon FMDD');
    v_recipients := array[v_sit.family_member_id, v_sit.co_parent_member_id, v_sit.caregiver_member_id];
    foreach v_recipient in array v_recipients loop
        if v_recipient is not null and v_recipient <> auth.uid() then
            insert into public.notifications
                (user_id, from_user_id, type, title, body, care_need_id, link)
            values (
                v_recipient,
                auth.uid(),
                'village_update',
                'No-show noted',
                v_name || ' noted that care on ' || v_when
                    || ' did not start as planned. The note stays on the booking record.',
                v_sit.care_need_id,
                '/sits/' || p_sit_id::text
            );
        end if;
    end loop;
end;
$$;
revoke execute on function public.report_care_no_show(uuid) from public, anon;
grant execute on function public.report_care_no_show(uuid) to authenticated;

-- ── 9 ── Suspension reaches discovery ────────────────────────────
-- Build #45's is_approved_caregiver, re-issued with the one change:
-- a sitter Breada has suspended (a member_review_flags row in the
-- 'suspended' state) is no longer an approved caregiver, so
-- community_need_previews and the other gated surfaces stop
-- offering her work. Review alone changes nothing here — only her
-- suspend tap does.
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
  )
  and not exists (
    select 1 from public.member_review_flags f
    where f.member_id = p_member_id
      and f.reason = 'sitter_reliability'
      and f.status = 'suspended'
  );
$function$;
