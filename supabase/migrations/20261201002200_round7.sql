-- ════════════════════════════════════════════════════════════════
-- 20261201002200 — Batch 4 / Round 7 (2026-12-02): support paths
-- that must reach a human.
--
-- §1–§2  The family's own Tell Opeari. Round 6 built the sitter's
--        private line (sitter_reports + submit_sitter_report) and
--        gated both doors to the caregiver seat; a family's only
--        "Contact Opeari" on the same care page was a mailto. This
--        is the mirror, seat for seat: family_reports +
--        submit_family_report + my_family_report, the same queue
--        shape, the same "I need support" concierge alert (a new
--        kind, family_support_request), the same guarantee — the
--        sitter never sees a report, its note, or that it exists.
--        The family seat includes the co-parent (Build #10 parity):
--        either the booking's family member or its co-parent may
--        report; the row records who actually sent it.
-- §3     A deletion request tells the operator. The Settings flow
--        sets members.deletion_requested_at directly (no RPC), so
--        a trigger carries the news: an in-app notification on the
--        operator's member row, inserted the moment the grace
--        clock starts. Before this, a member could enter the
--        30-day window — even mid-dispute — with nobody told.
-- §4     The purge fires on its own. purge_deleted_accounts() has
--        existed since the deletion build and nothing called it;
--        the 30-day promise fired only if a human remembered to
--        run SQL. pg_cron (verified available on this project)
--        now runs run_scheduled_account_purge() weekly: it calls
--        the purge, logs the run in account_purge_runs, and
--        notifies the operator whenever it removed someone. The
--        purge is state-based and idempotent, so a missed run
--        (e.g. the project paused) heals itself at the next one —
--        eligibility is computed from purge_after, never from a
--        schedule having fired.
--
-- Posture notes: family_reports is locked down exactly like
-- sitter_reports (RLS on, no app-role policies or grants; written
-- only by the definer RPC, read by the operator's secret-gated
-- functions). No production data changes; every object is new or
-- a trigger on an existing column.
-- ════════════════════════════════════════════════════════════════

-- ── §1 ── Family reports: the mirror table ──────────────────────
create table if not exists public.family_reports (
    id uuid primary key default gen_random_uuid(),
    sit_id uuid references public.sits(id) on delete set null,
    reporter_member_id uuid not null references public.members(id) on delete cascade,
    caregiver_member_id uuid references public.members(id) on delete set null,
    reason text not null
        check (reason in ('went_fine', 'felt_off', 'felt_unsafe', 'house_or_payment', 'other')),
    note text,
    needs_support boolean not null default false,
    source text not null default 'end_of_care'
        check (source in ('end_of_care', 'contact')),
    status text not null default 'open'
        check (status in ('open', 'reviewed')),
    created_at timestamptz not null default now(),
    reviewed_at timestamptz
);

create index if not exists family_reports_status_idx
    on public.family_reports (status, created_at desc);
create index if not exists family_reports_caregiver_idx
    on public.family_reports (caregiver_member_id, created_at desc);
create index if not exists family_reports_reporter_idx
    on public.family_reports (reporter_member_id, sit_id);

alter table public.family_reports enable row level security;
revoke all on table public.family_reports from anon, authenticated;

comment on table public.family_reports is
    'Round 7: a family''s private report to Opeari about a booking (end-of-care block or the standing Contact Opeari door). NEVER visible to the sitter — RLS on, no app-role policies, no app-role grants; written only by submit_family_report, read by the operator through the secret-gated admin functions.';

-- ── §2 ── The family's doors in ─────────────────────────────────
-- The caller must be the booking's own family seat — the family
-- member or the co-parent named on the booking. End-of-care
-- reports ride a completed booking; the standing contact door
-- rides a live one. A mirror of submit_sitter_report, including
-- the support alert pipe (operator notification + the concierge
-- email hook, kind family_support_request).
create or replace function public.submit_family_report(
    p_sit_id uuid,
    p_reason text,
    p_note text,
    p_needs_support boolean,
    p_source text
)
returns uuid
language plpgsql
security definer
set search_path = public, net
as $$
declare
    v_uid uuid := auth.uid();
    v_sit public.sits%rowtype;
    v_id uuid;
    v_note text := nullif(btrim(coalesce(p_note, '')), '');
    v_operator_text text;
    v_operator uuid;
    v_url text;
    v_secret text;
    v_when text;
    v_family_label text;
    v_sitter_label text;
begin
    if v_uid is null then
        raise exception 'sign in first';
    end if;
    if p_reason not in ('went_fine', 'felt_off', 'felt_unsafe', 'house_or_payment', 'other') then
        raise exception 'invalid report reason';
    end if;
    if p_source not in ('end_of_care', 'contact') then
        raise exception 'invalid report source';
    end if;
    if v_note is not null and length(v_note) > 2000 then
        raise exception 'that note is too long';
    end if;

    select * into v_sit from public.sits where id = p_sit_id;
    if not found
       or (v_sit.family_member_id is distinct from v_uid
           and v_sit.co_parent_member_id is distinct from v_uid) then
        raise exception 'only this booking''s family can send a report about it';
    end if;
    if p_source = 'end_of_care' and v_sit.status <> 'completed' then
        raise exception 'end-of-care reports ride a completed booking';
    end if;
    if p_source = 'contact' and v_sit.status not in ('confirmed', 'in_progress') then
        raise exception 'the contact door rides a live booking';
    end if;

    insert into public.family_reports
        (sit_id, reporter_member_id, caregiver_member_id, reason, note, needs_support, source)
    values
        (v_sit.id, v_uid, v_sit.caregiver_member_id, p_reason, v_note,
         coalesce(p_needs_support, false), p_source)
    returning id into v_id;

    -- "I need support" fires the same concierge alert pipe the
    -- sitter's toggle uses — the operator's in-app notification
    -- plus the send-concierge-alert email hook. The email half is
    -- exception-guarded and warn-and-skip when unconfigured, so
    -- mail can never block the report itself.
    if coalesce(p_needs_support, false) then
        select value into v_operator_text
          from public.private_config where key = 'operator_member_id';
        if v_operator_text is not null
           and v_operator_text ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
            v_operator := v_operator_text::uuid;
            v_when := to_char(v_sit.sit_date, 'Dy, Mon FMDD');
            v_family_label := coalesce(public.wave2_member_label(v_uid), 'A family');
            v_sitter_label := coalesce(public.wave2_member_label(v_sit.caregiver_member_id), 'A sitter');
            insert into public.notifications
                (user_id, from_user_id, type, title, body, care_need_id, link)
            values (
                v_operator,
                v_uid,
                'village_update',
                'A family asked for support',
                v_family_label || ' asked for support on the booking with ' || v_sitter_label
                    || ' (' || v_when || '). Their report is in your admin queue — the sitter has not been told anything.',
                v_sit.care_need_id,
                '/sits/' || v_sit.id::text
            );
        end if;

        begin
            select value into v_url
              from public.private_config where key = 'concierge_alert_function_url';
            select value into v_secret
              from public.private_config where key = 'concierge_alert_secret';
            if v_url is null or v_secret is null then
                raise warning 'family report %: concierge alert config missing - skipping support email', v_id;
            else
                perform net.http_post(
                    url := v_url,
                    body := jsonb_build_object(
                        'sitId', v_sit.id,
                        'kind', 'family_support_request',
                        'subjectMemberId', v_uid,
                        'reportId', v_id
                    ),
                    headers := jsonb_build_object(
                        'Content-Type', 'application/json',
                        'x-internal-secret', v_secret
                    ),
                    timeout_milliseconds := 15000
                );
            end if;
        exception when others then
            raise warning 'family report %: support alert hook failed: %', v_id, sqlerrm;
        end;
    end if;

    return v_id;
end;
$$;
revoke execute on function public.submit_family_report(uuid, text, text, boolean, text) from public, anon;
grant execute on function public.submit_family_report(uuid, text, text, boolean, text) to authenticated;

-- The only way back: a family reads its OWN latest end-of-care
-- report on its OWN booking (so the block can say "already sent").
create or replace function public.my_family_report(p_sit_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_row public.family_reports%rowtype;
begin
    if v_uid is null then
        return null;
    end if;
    select * into v_row
      from public.family_reports
     where sit_id = p_sit_id
       and reporter_member_id = v_uid
       and source = 'end_of_care'
     order by created_at desc
     limit 1;
    if not found then
        return null;
    end if;
    return jsonb_build_object(
        'id', v_row.id,
        'reason', v_row.reason,
        'needs_support', v_row.needs_support,
        'created_at', v_row.created_at
    );
end;
$$;
revoke execute on function public.my_family_report(uuid) from public, anon;
grant execute on function public.my_family_report(uuid) to authenticated;

-- ── §3 ── A deletion request tells the operator ─────────────────
create or replace function public.notify_operator_on_deletion_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_operator_text text;
    v_operator uuid;
    v_label text;
begin
    begin
        select value into v_operator_text
          from public.private_config where key = 'operator_member_id';
        if v_operator_text is not null
           and v_operator_text ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
            v_operator := v_operator_text::uuid;
            if v_operator is distinct from new.id then
                v_label := coalesce(public.wave2_member_label(new.id), 'A member');
                insert into public.notifications
                    (user_id, from_user_id, type, title, body, care_need_id, link)
                values (
                    v_operator,
                    new.id,
                    'village_update',
                    'A member asked to delete their account',
                    v_label || ' asked to delete their account. The 30-day grace period runs to '
                        || to_char(new.purge_after, 'Mon FMDD, YYYY')
                        || ' — signing back in cancels it, and the scheduled purge removes the account after that date.',
                    null,
                    '/admin-waitlist'
                );
            end if;
        end if;
    exception when others then
        -- The member's own settings save never fails over an
        -- operator notification.
        raise warning 'deletion-request notice for member % failed: %', new.id, sqlerrm;
    end;
    return new;
end;
$$;
revoke execute on function public.notify_operator_on_deletion_request() from public, anon, authenticated;

drop trigger if exists members_deletion_requested_notify on public.members;
create trigger members_deletion_requested_notify
    after update of deletion_requested_at on public.members
    for each row
    when (old.deletion_requested_at is null and new.deletion_requested_at is not null)
    execute function public.notify_operator_on_deletion_request();

-- ── §4 ── The scheduled purge ───────────────────────────────────
create table if not exists public.account_purge_runs (
    id uuid primary key default gen_random_uuid(),
    ran_at timestamptz not null default now(),
    purged_count integer not null default 0
);
alter table public.account_purge_runs enable row level security;
revoke all on table public.account_purge_runs from anon, authenticated;

comment on table public.account_purge_runs is
    'Round 7: one row per scheduled purge run — the audit trail that the 30-day deletion promise is actually being kept. Written only by run_scheduled_account_purge; read by the operator in SQL.';

create or replace function public.run_scheduled_account_purge()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
    v_count integer;
    v_operator_text text;
    v_operator uuid;
begin
    v_count := public.purge_deleted_accounts();
    insert into public.account_purge_runs (purged_count) values (v_count);

    if v_count > 0 then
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
                    'Scheduled purge completed',
                    'The scheduled account purge permanently removed '
                        || v_count::text || ' account' || case when v_count = 1 then '' else 's' end
                        || ' whose 30-day grace period had ended.',
                    null,
                    '/admin-waitlist'
                );
            end if;
        exception when others then
            raise warning 'purge-complete notice failed: %', sqlerrm;
        end;
    end if;

    return v_count;
end;
$$;
revoke execute on function public.run_scheduled_account_purge() from public, anon, authenticated;
grant execute on function public.run_scheduled_account_purge() to service_role;

-- pg_cron does the calling: Mondays 11:17 UTC (early morning in
-- Los Angeles, ahead of the day). cron.schedule with a job name
-- replaces an existing job of that name, so re-applying this
-- migration never duplicates the schedule. If the extension is
-- somehow absent the migration still lands — the DO block skips
-- the schedule and the report flags it.
create extension if not exists pg_cron;

do $schedule$
begin
    if exists (select 1 from pg_extension where extname = 'pg_cron') then
        perform cron.schedule(
            'opeari-account-purge',
            '17 11 * * 1',
            $job$select public.run_scheduled_account_purge();$job$
        );
    else
        raise warning 'pg_cron unavailable — the account purge is NOT scheduled; run_scheduled_account_purge must be called another way.';
    end if;
end;
$schedule$;
