-- ============================================================================
-- Batch 2 (2026-12-02): feedback tags, the quiet "No" flag,
-- backups-first reopen, and the data half of one-tap rebook
-- ============================================================================
-- Rides on top of the whole chain through 20261201001700_round6.sql.
-- FILE ONLY in its build — applied at ship time, in manifest order.
-- Breada approved all three additions on Dec 2, after the Round 6
-- fix batch replaced stars with the blind reflection.
--
--   §1  Reflection TAGS (both directions). The post-completion
--       reflection gains tap-tags beside the note and the "again"
--       answer:
--         family → sitter:  on_time, great_updates, followed_plan,
--                           warm_with_kids, calm_under_pressure,
--                           left_tidy
--         sitter → family:  clear_instructions, home_as_described,
--                           home_on_time, paid_promptly,
--                           easy_to_reach
--       Stored as text[] on the sits row (family_tags /
--       caregiver_tags), each column CHECK-fenced to its own side's
--       set. Tags are revealed under the SAME mutual blind rule as
--       the note — the read rule lives in the clients, exactly as
--       Round 6 left it. Tags are NEVER public, NEVER aggregated,
--       NEVER on a profile: private feedback between the two
--       parties, plus the operator's concierge view of the booking.
--       There are no negative tags — a concern routes to the
--       private channels (Tell Opeari for sitters; §2's flag and
--       the existing paths for families), never to a chip.
--
--   §2  The quiet "No" flag. When either side answers "No" to the
--       again-question, save_care_reflection (§3) also writes one
--       row to reflection_flags — Breada's queue, tagged with the
--       booking and which side answered. QUEUE ONLY: no email, no
--       in-app alert — her words were "quietly flags in her queue,"
--       and the support-flag pipe exists for the things that cannot
--       wait. The flag is operator-only metadata: the table follows
--       the sitter_reports pattern (RLS on, no app-role policies,
--       no app-role grants), read and resolved only through the
--       secret-gated admin functions. Nothing about the flag is
--       visible to either party; the ANSWER itself still blind-
--       reveals as Round 6 designed — the flag is not the answer,
--       it is her copy of the fact that it happened.
--
--   §3  save_care_reflection re-issued with the tags parameter:
--       (uuid, text, text, text[]). The Round 6 (uuid, text, text)
--       signature is dropped so no client can save a reflection
--       the new form doesn't know about. Tag values are validated
--       against the CALLER's side server-side — a family cannot
--       write sitter-side tags, whatever a client sends.
--
--   §4  BACKUPS-FIRST REOPEN. The reliability followup (last
--       re-issued in the fix pass §7) is re-issued with its reopen
--       block extended: when a sitter cancel / no-show reopens a
--       need, the family's trusted circle is asked FIRST —
--         (a) caregivers who have completed a booking for this
--             family before (past sitters), then
--         (b) caregivers connected to the family (accepted My
--             Village connections who are approved caregivers),
--       computed by care_need_backup_ids() (§5). Each backup gets
--       the request at once — an in-app care_need notification
--       ("The [family] family needs care again — their sitter had
--       to cancel", the session's when on it) plus the backup
--       email hook below — and can open and act on the need
--       immediately: the trigger completes the connection first
--       (the ensure_connection_for_care_send completion, mirrored
--       server-side; a past sitter has already been introduced to
--       this family in real life, and a directed request IS an
--       introduction in this product — build #38's rule). The
--       need's wider COMMUNITY visibility then waits out a
--       head-start: care_needs.community_opens_at is stamped
--       now() + 2 hours (the default — flagged for the founder's
--       veto) and community_need_previews() /
--       community_need_preview(uuid) are re-issued (§6) to hold a
--       need back until that instant. A village_only need has no
--       community audience, so no delay applies — the backups
--       simply get their fresh request. A family with NO backups
--       behaves exactly as today: no stamps, no delay, the same
--       notices. Every prior rule still holds: reopen only while
--       the care window has not passed, the cancelling sitter is
--       excluded from the backup set (she never sees the reopen),
--       and the audience defaults after the head-start are
--       unchanged. The family's own reopen notice now says
--       plainly that their backups were asked first.
--
--   §5  care_need_backup_ids(family, exclude, exclude2): the
--       backup set as one derived read (the reliability build's
--       philosophy — derived from the record, never a second
--       stored truth). Both branches pass the one gate,
--       is_approved_caregiver(), so a suspended sitter is nobody's
--       backup. Service-role only; the trigger calls it as owner.
--
--   §6  The community gate: both preview RPCs re-issued whole
--       from their latest bodies (build #6 §9 / chunk 2 §2) with
--       ONE added line each, marked inline.
--
--   One-tap rebook needs NO schema: it is a client path into the
--       existing create form, pre-filled from the completed
--       booking's need with the date and time left blank.
--
-- Out-of-band config this build adds (insert into private_config /
-- Netlify env at ship time, following the cancellation pattern —
-- the hook skips quietly until configured):
--   private_config: backup_alert_function_url
--                   = https://opeari.com/.netlify/functions/send-backup-alert
--   private_config: backup_alert_secret=<redacted>
--   Netlify env:    BACKUP_ALERT_SECRET=<redacted>
-- ============================================================================

-- ── §1 ── Reflection tags on the booking ─────────────────────────
alter table public.sits
    add column if not exists family_tags text[],
    add column if not exists caregiver_tags text[];

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'sits_family_tags_check') then
        alter table public.sits
            add constraint sits_family_tags_check
            check (family_tags is null or family_tags <@ array[
                'on_time', 'great_updates', 'followed_plan',
                'warm_with_kids', 'calm_under_pressure', 'left_tidy'
            ]::text[]);
    end if;
    if not exists (select 1 from pg_constraint where conname = 'sits_caregiver_tags_check') then
        alter table public.sits
            add constraint sits_caregiver_tags_check
            check (caregiver_tags is null or caregiver_tags <@ array[
                'clear_instructions', 'home_as_described', 'home_on_time',
                'paid_promptly', 'easy_to_reach'
            ]::text[]);
    end if;
end $$;

comment on column public.sits.family_tags is
    'Batch 2: the family''s feedback tags on the sitter, tapped in the post-care reflection (on_time / great_updates / followed_plan / warm_with_kids / calm_under_pressure / left_tidy). Private: revealed to the sitter under the reflection''s blind rule and visible in the operator''s view of the booking — never public, never aggregated, never on a profile.';
comment on column public.sits.caregiver_tags is
    'Batch 2: the sitter''s feedback tags on the family, tapped in the post-care reflection (clear_instructions / home_as_described / home_on_time / paid_promptly / easy_to_reach). Private: revealed to the family under the reflection''s blind rule and visible in the operator''s view of the booking — never public, never aggregated, never on a profile.';

-- ── §2 ── reflection_flags: the quiet "No" queue ─────────────────
-- One flag per (booking, side), ever: a booking holds one
-- reflection per side, so one "No" per side is the whole universe.
-- Written only by save_care_reflection (§3); read and resolved
-- only by Breada through the secret-gated admin functions
-- (get-reflection-flags / resolve-reflection-flag). The
-- sitter_reports pattern, exactly: RLS on, no policies, no grants.
create table if not exists public.reflection_flags (
    id uuid primary key default gen_random_uuid(),
    sit_id uuid references public.sits(id) on delete set null,
    answered_by_member_id uuid not null references public.members(id) on delete cascade,
    about_member_id uuid references public.members(id) on delete set null,
    side text not null
        check (side in ('family', 'caregiver')),
    status text not null default 'open'
        check (status in ('open', 'reviewed')),
    created_at timestamptz not null default now(),
    reviewed_at timestamptz,
    unique (sit_id, side)
);

create index if not exists reflection_flags_status_idx
    on public.reflection_flags (status, created_at desc);
create index if not exists reflection_flags_about_idx
    on public.reflection_flags (about_member_id, created_at desc);

alter table public.reflection_flags enable row level security;
revoke all on table public.reflection_flags from anon, authenticated;

comment on table public.reflection_flags is
    'Batch 2: the operator-only record that one side answered "No" to the reflection''s again-question on a booking. Queue only — no alert fires. NEVER visible to either party: RLS on, no app-role policies, no app-role grants; written only by save_care_reflection, read by the operator through the secret-gated admin functions.';

-- ── §3 ── save_care_reflection: tags in, "No" flagged ────────────
-- Round 6's body, person-matched exactly as before, extended:
-- the tags ride with the note and the answer, validated against
-- the caller's own side's set; a "No" answer also writes the §2
-- flag, in the same transaction, so the queue can never disagree
-- with the reflection it came from.
drop function if exists public.save_care_reflection(uuid, text, text);

create or replace function public.save_care_reflection(p_sit_id uuid, p_text text, p_again text, p_tags text[])
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_sit public.sits%rowtype;
    v_uid uuid := auth.uid();
    v_family_set text[] := array[
        'on_time', 'great_updates', 'followed_plan',
        'warm_with_kids', 'calm_under_pressure', 'left_tidy'];
    v_caregiver_set text[] := array[
        'clear_instructions', 'home_as_described', 'home_on_time',
        'paid_promptly', 'easy_to_reach'];
    v_tags text[];
    v_side text;
begin
    if p_again is not null and p_again not in ('yes', 'if_needed', 'no') then
        raise exception 'invalid again answer';
    end if;

    select * into v_sit from public.sits where id = p_sit_id;
    if not found or v_uid is null then
        return; -- the Round 6 silent no-op for anyone not on the booking
    end if;

    if v_uid = v_sit.family_member_id or v_uid = v_sit.co_parent_member_id then
        v_side := 'family';
    elsif v_uid = v_sit.caregiver_member_id then
        v_side := 'caregiver';
    else
        return;
    end if;

    -- Tags: the caller's own side's set only, de-duplicated, an
    -- empty set stored as NULL (no tags is no tags, not an array).
    if p_tags is not null and cardinality(p_tags) > 0 then
        if v_side = 'family' and not (p_tags <@ v_family_set) then
            raise exception 'those tags are not part of the family reflection';
        end if;
        if v_side = 'caregiver' and not (p_tags <@ v_caregiver_set) then
            raise exception 'those tags are not part of the sitter reflection';
        end if;
        select array_agg(distinct t) into v_tags from unnest(p_tags) as t;
    end if;

    if v_side = 'family' then
        update public.sits
           set family_reflection = p_text,
               family_again = p_again,
               family_tags = v_tags,
               family_reflection_at = now()
         where id = p_sit_id
           and (family_member_id = v_uid or co_parent_member_id = v_uid);
    else
        update public.sits
           set caregiver_reflection = p_text,
               caregiver_again = p_again,
               caregiver_tags = v_tags,
               caregiver_reflection_at = now()
         where id = p_sit_id
           and caregiver_member_id = v_uid;
    end if;

    -- The quiet flag: queue only, in this same transaction. A
    -- re-save can never stack a second one (the unique (sit_id,
    -- side) keeps it to one, and the conflict is ignored).
    if p_again = 'no' then
        insert into public.reflection_flags
            (sit_id, answered_by_member_id, about_member_id, side)
        values (
            p_sit_id,
            v_uid,
            case when v_side = 'family' then v_sit.caregiver_member_id
                 else v_sit.family_member_id end,
            v_side
        )
        on conflict (sit_id, side) do nothing;
    end if;
end;
$$;
revoke execute on function public.save_care_reflection(uuid, text, text, text[]) from public, anon;
grant execute on function public.save_care_reflection(uuid, text, text, text[]) to authenticated;

-- ── §4 ── The reopen's new stamps ────────────────────────────────
alter table public.care_needs
    add column if not exists backups_asked_at timestamptz,
    add column if not exists community_opens_at timestamptz;

comment on column public.care_needs.backups_asked_at is
    'Batch 2: stamped by the reliability followup when an auto-reopen asked this family''s backups (past sitters + connected caregivers) first. Null when the reopen had no backups to ask — the need then behaves exactly as the reliability build left it.';
comment on column public.care_needs.community_opens_at is
    'Batch 2: the head-start gate for a community need reopened to backups first — community_need_previews / community_need_preview hold the need back until this instant (reopen + 2 hours). Null means no hold: visible on the normal rules. Backups are never gated by it — they hold a direct request.';

-- ── §5 ── The backup set, derived ────────────────────────────────
create or replace function public.care_need_backup_ids(
    p_family_id uuid,
    p_exclude_id uuid,
    p_exclude_id_2 uuid
)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
    select distinct b.backup_id
      from (
            -- (a) past sitters: a completed booking with this family
            select s.caregiver_member_id as backup_id
              from public.sits s
             where s.family_member_id = p_family_id
               and s.status = 'completed'
            union
            -- (b) connected caregivers: an accepted My Village
            -- connection, either direction
            select case when c.requester_id = p_family_id
                        then c.recipient_id else c.requester_id end
              from public.connections c
             where c.status = 'accepted'
               and (c.requester_id = p_family_id
                    or c.recipient_id = p_family_id)
           ) b
     where b.backup_id is not null
       and b.backup_id <> p_family_id
       and b.backup_id is distinct from p_exclude_id
       and b.backup_id is distinct from p_exclude_id_2
       and public.is_approved_caregiver(b.backup_id)
$$;
revoke execute on function public.care_need_backup_ids(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.care_need_backup_ids(uuid, uuid, uuid) to service_role;

comment on function public.care_need_backup_ids(uuid, uuid, uuid) is
    'Batch 2: a family''s backups for the reopen head-start — past sitters (completed bookings) plus connected approved caregivers, minus the people on the cancelled booking. Derived from the record on every call; service-role only (the reliability followup calls it as owner).';

-- ── §6 ── The followup: backups first on a reopen ────────────────
-- The fix pass §7 body, re-issued with the reopen block extended
-- (marked BATCH 2 inline): the backup set is computed and asked
-- inside the same transaction as the reopen itself — the stamps,
-- the connections, the request notifications — so a reopen can
-- never half-happen. The backup EMAIL hook is the one exception,
-- exception-guarded per recipient like every hook in this
-- function, so mail can never block the record.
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
    v_flagged boolean := false;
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
    -- BATCH 2: the backup head-start's working set.
    v_backups uuid[] := '{}';
    v_backup uuid;
    v_backup_count int := 0;
    v_family_first text;
    v_tail text;
    v_opens_at timestamptz;
    v_burl text;
    v_bsecret text;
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

            -- ── BATCH 2: backups first ───────────────────────────
            -- The family's trusted circle is asked before the need
            -- opens wider: past sitters, then connected caregivers
            -- (care_need_backup_ids §5 — the cancelling sitter and
            -- the co-parent are excluded, so the sitter who just
            -- cancelled never sees the reopen). Each backup is
            -- connected first (the job page's read policy requires
            -- it — the ensure_connection_for_care_send completion,
            -- mirrored here), then holds the request: one in-app
            -- care_need notification per (backup, need), the
            -- build #38 rule, plus the email hook.
            select coalesce(array_agg(b), '{}')
              into v_backups
              from public.care_need_backup_ids(
                       new.family_member_id,
                       new.caregiver_member_id,
                       new.co_parent_member_id) as b;
            v_backup_count := coalesce(array_length(v_backups, 1), 0);

            if v_backup_count > 0 then
                v_opens_at := case when v_need.visibility = 'community'
                                   then now() + interval '2 hours'
                                   else null end;
                update public.care_needs
                   set backups_asked_at = now(),
                       community_opens_at = coalesce(v_opens_at, community_opens_at),
                       updated_at = now()
                 where id = v_need.id;

                select first_name into v_family_first
                  from public.members where id = new.family_member_id;

                -- The email hook's config, read once (warn-and-skip
                -- below when unset, like every hook in this build).
                select value into v_burl
                  from public.private_config where key = 'backup_alert_function_url';
                select value into v_bsecret
                  from public.private_config where key = 'backup_alert_secret';

                foreach v_backup in array v_backups loop
                    if not exists (
                        select 1 from public.connections c
                         where c.status = 'accepted'
                           and ((c.requester_id = new.family_member_id and c.recipient_id = v_backup)
                                or (c.requester_id = v_backup and c.recipient_id = new.family_member_id))
                    ) then
                        update public.connections
                           set status = 'accepted', responded_at = now(), updated_at = now()
                         where requester_id = new.family_member_id
                           and recipient_id = v_backup;
                        if not found then
                            insert into public.connections (requester_id, recipient_id, status)
                            values (new.family_member_id, v_backup, 'accepted');
                        end if;
                    end if;

                    if not exists (
                        select 1 from public.notifications dn
                         where dn.user_id = v_backup
                           and dn.type = 'care_need'
                           and dn.care_need_id = v_need.id
                           and dn.link = '/jobs/' || v_need.id::text
                    ) then
                        insert into public.notifications
                            (user_id, from_user_id, type, title, body, care_need_id, link)
                        values (
                            v_backup,
                            new.family_member_id,
                            'care_need',
                            'The ' || coalesce(v_family_first, 'A') || ' family needs care again',
                            case when v_event = 'sitter_cancel'
                                 then 'Their sitter had to cancel the care on ' || v_when
                                      || '. You are one of their backups, so you are seeing this first.'
                                 else 'Their sitter did not arrive for the care on ' || v_when
                                      || '. You are one of their backups, so you are seeing this first.'
                            end,
                            v_need.id,
                            '/jobs/' || v_need.id::text
                        );
                    end if;

                    begin
                        if v_burl is null or v_bsecret is null then
                            raise warning 'reliability: backup alert config missing - skipping backup email for booking %', new.id;
                        else
                            perform net.http_post(
                                url := v_burl,
                                body := jsonb_build_object(
                                    'needId', v_need.id,
                                    'sitId', new.id,
                                    'recipientId', v_backup
                                ),
                                headers := jsonb_build_object(
                                    'Content-Type', 'application/json',
                                    'x-internal-secret', v_bsecret
                                ),
                                timeout_milliseconds := 15000
                            );
                        end if;
                    exception when others then
                        raise warning 'reliability: backup alert hook failed for booking %: %', new.id, sqlerrm;
                    end;
                end loop;
            end if;

            -- Tell the family plainly: what happened, that the need
            -- is live again, and that the Opeari team has been
            -- alerted. BATCH 2: with backups asked, the tail says so
            -- — who got the first chance, and (for a community need)
            -- when the wider opening happens.
            v_tail := case when v_backup_count > 0
                           then 'Your need is live again — we asked your backups first (your past sitters and connected caregivers)'
                                || case when v_opens_at is not null
                                        then ', and it opens to your caregivers and the community at '
                                             || to_char(v_opens_at, 'FMHH:MI AM')
                                        else '' end
                                || '. The Opeari team has been alerted.'
                           else 'Your need is live again for ' || v_audience
                                || ', and the Opeari team has been alerted.' end;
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
                                  || '. ' || v_tail
                             else v_subject_label || ' did not arrive for the care on ' || v_when
                                  || '. ' || v_tail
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

    -- Fix pass (Dec 1, settled): a sitter no-show flags for review
    -- IMMEDIATELY, on its own — it does not wait for the pooled
    -- threshold. Cancels stay pooled exactly as built (each counts
    -- one; the threshold flags). The flag insert is unchanged in
    -- shape; only the condition widened, for this one event kind.
    if (v_total >= v_threshold or v_event = 'sitter_no_show')
       and not exists (select 1 from public.member_review_flags f
                        where f.member_id = v_subject
                          and f.reason = v_reason
                          and f.status in ('open', 'suspended')) then
        insert into public.member_review_flags (member_id, reason, event_count)
        values (v_subject, v_reason, v_total);
        v_flagged := true;
        v_crossed := v_total >= v_threshold;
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
                    || case when v_crossed then ' Threshold reached — flagged for your review.'
                            when v_flagged then ' Flagged for your review — a no-show flags on its own.'
                            else '' end;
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

-- ── §7 ── The community gate: the head-start hold ────────────────
-- community_need_previews re-issued whole from build #6 §9 (the
-- latest definition) with ONE change, marked inline: a reopened
-- need whose community opening is still in the future is held
-- back. Backups never travel this path — they hold a direct
-- request and read the row through their connection.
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
grant execute on function public.community_need_previews() to authenticated;

-- community_need_preview(uuid) re-issued whole from chunk 2 §2
-- (the latest definition) with the same ONE line: the click-in
-- honors the head-start too, so a community caregiver who somehow
-- holds the link during the hold gets the same answer as browse.
-- REPAIRED 2026-12-02 (staging rehearsal): chunk 2's
-- "Caregiver proposes her own rate" policy on
-- care_need_rate_proposals calls this function, so the bare drop
-- failed with 2BP01. The policy is dropped here and re-created
-- verbatim (chunk 2's text) at the end of this section, after the
-- replacement function exists — the policy's end state is
-- unchanged.
drop policy if exists "Caregiver proposes her own rate"
    on public.care_need_rate_proposals;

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
    and dist.miles <= public.community_radius_miles_for(coalesce(n.kind, n.care_type))
    -- BATCH 2: the backups' head-start, same line as browse.
    and (n.community_opens_at is null or n.community_opens_at <= now());
end;
$function$;
grant execute on function public.community_need_preview(uuid) to authenticated;

-- REPAIRED 2026-12-02 (staging rehearsal): re-create the policy
-- dropped above, verbatim from chunk 2 §2 where it was born, now
-- that the replacement community_need_preview(uuid) exists.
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
