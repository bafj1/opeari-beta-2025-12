-- ============================================================================
-- Round 6 (2026-12-02): the care-page lens review fixes
-- ============================================================================
-- Rides on top of the whole chain through 20261201001600_walkthrough.sql.
-- FILE ONLY in its build — applied at ship time, in manifest order.
--
--   §1  sits.family_again / caregiver_again — the reflection's new
--       one-tap answer ("Would you care for this family again?" /
--       "Would you book this sitter again?": yes / if_needed / no),
--       replacing the required star rating (Round 6 Q3). The star
--       columns stay exactly as they are: reflections recorded
--       before this build keep their stars in the booking's History
--       between the two people who were there; nothing is deleted
--       or rewritten.
--   §2  save_care_reflection re-issued WITHOUT the star parameter:
--       the note stays optional and blind (visible to the other
--       side once both have shared, or after 24 hours — the read
--       rule lives in the clients, as before), and the "again"
--       answer rides with it. The old (uuid, integer, text)
--       signature is dropped so no client can write a star again.
--   §3  member_rating_aggregate RETIRED (Round 6 Q3): the >=5
--       session public profile score ("★ 4.8 · N sessions") was a
--       review system by the back door, against the settled
--       "endorsements, not reviews." Execute is revoked from the
--       app roles; the function and every stored reflection stay
--       untouched — only the display path dies.
--   §4  sitter_reports — the sitter's private line to Opeari
--       (Round 6 Q4): a report about a booking, from its sitter,
--       that the family can NEVER read. RLS is on with NO policies
--       for the app roles and every grant revoked (the
--       member_review_flags pattern): the only client path in is
--       submit_sitter_report, the only path back to the sitter is
--       my_sitter_report (her own latest word on her own booking),
--       and Breada reads the queue through the secret-gated admin
--       functions on the service role. A report whose sitter asked
--       for support also fires the concierge alert pipe — the
--       operator notification + the send-concierge-alert email hook
--       the reliability build already runs (same private_config
--       keys, same secret) — exception-guarded, so mail can never
--       block the record.
--   §5  members.search_prompt_answered_at — the sitter's answer
--       stamp for the search opt-in prompt (Round 6 Q5): discovery
--       defaults OFF (fix pass §4); the Profile Strength item and
--       the one-time post-approval card ask once, and either answer
--       ("Yes, show me" sets privacy_appear_in_search; "Not now"
--       sets only this stamp) ends the asking. Settings stays the
--       control of record for the flag itself.
--
-- Out-of-band config: NONE new (the concierge alert config from the
-- reliability build carries §4's support hook).
-- ============================================================================

-- ── §1 ── The "again" answers ────────────────────────────────────
alter table public.sits
    add column if not exists family_again text,
    add column if not exists caregiver_again text;

do $$
begin
    if not exists (select 1 from pg_constraint where conname = 'sits_family_again_check') then
        alter table public.sits
            add constraint sits_family_again_check
            check (family_again is null or family_again in ('yes', 'if_needed', 'no'));
    end if;
    if not exists (select 1 from pg_constraint where conname = 'sits_caregiver_again_check') then
        alter table public.sits
            add constraint sits_caregiver_again_check
            check (caregiver_again is null or caregiver_again in ('yes', 'if_needed', 'no'));
    end if;
end $$;

comment on column public.sits.family_again is
    'Round 6: the family''s answer to "Would you book this sitter again?" (yes / if_needed / no), saved with their post-care reflection via save_care_reflection. Private to the two parties and the operator — never aggregated, never shown on a profile.';
comment on column public.sits.caregiver_again is
    'Round 6: the sitter''s answer to "Would you care for this family again?" (yes / if_needed / no), saved with her post-care reflection via save_care_reflection. Private to the two parties and the operator — never aggregated, never shown on a profile.';

-- ── §2 ── save_care_reflection without stars ─────────────────────
-- Person-matched exactly as the round-3 original: the family side
-- is the booking parent or the co-parent; the sitter is the
-- booking's caregiver. The star parameter is gone — a reflection
-- is a note and an answer now, not a score.
drop function if exists public.save_care_reflection(uuid, integer, text);

create or replace function public.save_care_reflection(p_sit_id uuid, p_text text, p_again text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if p_again is not null and p_again not in ('yes', 'if_needed', 'no') then
        raise exception 'invalid again answer';
    end if;
    update public.sits
       set family_reflection = p_text,
           family_again = p_again,
           family_reflection_at = now()
     where id = p_sit_id
       and (family_member_id = auth.uid() or co_parent_member_id = auth.uid());
    update public.sits
       set caregiver_reflection = p_text,
           caregiver_again = p_again,
           caregiver_reflection_at = now()
     where id = p_sit_id
       and caregiver_member_id = auth.uid();
end;
$$;
revoke execute on function public.save_care_reflection(uuid, text, text) from public, anon;
grant execute on function public.save_care_reflection(uuid, text, text) to authenticated;

-- ── §3 ── The profile aggregate is retired ───────────────────────
-- The display path dies here and in the clients (the
-- RatingAggregate component and its two call sites are removed in
-- this build). The function itself stays — revoking execute is
-- the whole change; stored reflections are untouched.
revoke execute on function public.member_rating_aggregate(uuid) from public, anon, authenticated;

-- ── §4 ── Sitter reports: her private line to Opeari ─────────────
create table if not exists public.sitter_reports (
    id uuid primary key default gen_random_uuid(),
    sit_id uuid references public.sits(id) on delete set null,
    reporter_member_id uuid not null references public.members(id) on delete cascade,
    family_member_id uuid references public.members(id) on delete set null,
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

create index if not exists sitter_reports_status_idx
    on public.sitter_reports (status, created_at desc);
create index if not exists sitter_reports_family_idx
    on public.sitter_reports (family_member_id, created_at desc);
create index if not exists sitter_reports_reporter_idx
    on public.sitter_reports (reporter_member_id, sit_id);

alter table public.sitter_reports enable row level security;
revoke all on table public.sitter_reports from anon, authenticated;

comment on table public.sitter_reports is
    'Round 6: a sitter''s private report to Opeari about a booking (end-of-care block or the standing Contact Opeari door). NEVER visible to the family — RLS on, no app-role policies, no app-role grants; written only by submit_sitter_report, read by the operator through the secret-gated admin functions.';

-- The only way in. The caller must be the booking's own sitter —
-- this channel is hers; the family seat has no door here at all.
-- End-of-care reports ride a completed booking; the standing
-- contact door rides a live one (confirmed / in progress).
create or replace function public.submit_sitter_report(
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
    v_sitter_label text;
    v_family_label text;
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
    if not found or v_sit.caregiver_member_id is distinct from v_uid then
        raise exception 'only this booking''s sitter can send a report about it';
    end if;
    if p_source = 'end_of_care' and v_sit.status <> 'completed' then
        raise exception 'end-of-care reports ride a completed booking';
    end if;
    if p_source = 'contact' and v_sit.status not in ('confirmed', 'in_progress') then
        raise exception 'the contact door rides a live booking';
    end if;

    insert into public.sitter_reports
        (sit_id, reporter_member_id, family_member_id, reason, note, needs_support, source)
    values
        (v_sit.id, v_uid, v_sit.family_member_id, p_reason, v_note,
         coalesce(p_needs_support, false), p_source)
    returning id into v_id;

    -- "I need support" fires the concierge alert pipe: an in-app
    -- notification on the operator's own member row, plus the
    -- send-concierge-alert email hook — the reliability build's
    -- config and secret, one new kind. The email half is
    -- exception-guarded and warn-and-skip when unconfigured, so
    -- mail can never block the report itself.
    if coalesce(p_needs_support, false) then
        select value into v_operator_text
          from public.private_config where key = 'operator_member_id';
        if v_operator_text is not null
           and v_operator_text ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
            v_operator := v_operator_text::uuid;
            v_when := to_char(v_sit.sit_date, 'Dy, Mon FMDD');
            v_sitter_label := coalesce(public.wave2_member_label(v_uid), 'A sitter');
            v_family_label := coalesce(public.wave2_member_label(v_sit.family_member_id), 'A family');
            insert into public.notifications
                (user_id, from_user_id, type, title, body, care_need_id, link)
            values (
                v_operator,
                v_uid,
                'village_update',
                'A sitter asked for support',
                v_sitter_label || ' asked for support on the booking with ' || v_family_label
                    || ' (' || v_when || '). Her report is in your admin queue — the family has not been told anything.',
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
                raise warning 'sitter report %: concierge alert config missing - skipping support email', v_id;
            else
                perform net.http_post(
                    url := v_url,
                    body := jsonb_build_object(
                        'sitId', v_sit.id,
                        'kind', 'sitter_support_request',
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
            raise warning 'sitter report %: support alert hook failed: %', v_id, sqlerrm;
        end;
    end if;

    return v_id;
end;
$$;
revoke execute on function public.submit_sitter_report(uuid, text, text, boolean, text) from public, anon;
grant execute on function public.submit_sitter_report(uuid, text, text, boolean, text) to authenticated;

-- The only way back: a sitter reads her OWN latest end-of-care
-- report on her OWN booking (so the block can say "already sent").
-- Nothing about anyone else's reports — and nothing at all for the
-- family seat — is reachable through the app roles.
create or replace function public.my_sitter_report(p_sit_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_row public.sitter_reports%rowtype;
begin
    if auth.uid() is null then
        return null;
    end if;
    select * into v_row
      from public.sitter_reports
     where sit_id = p_sit_id
       and reporter_member_id = auth.uid()
       and source = 'end_of_care'
     order by created_at desc
     limit 1;
    if not found then
        return null;
    end if;
    return jsonb_build_object(
        'reason', v_row.reason,
        'needs_support', v_row.needs_support,
        'created_at', v_row.created_at
    );
end;
$$;
revoke execute on function public.my_sitter_report(uuid) from public, anon;
grant execute on function public.my_sitter_report(uuid) to authenticated;

-- ── §5 ── The search prompt's answer stamp ───────────────────────
alter table public.members
    add column if not exists search_prompt_answered_at timestamptz;

comment on column public.members.search_prompt_answered_at is
    'Round 6: when the sitter answered the "appear in search" prompt (Profile Strength item or the one-time post-approval card). Either answer stamps it — "Yes, show me" also sets privacy_appear_in_search; the asking never repeats. Settings remains the control of record for the flag.';
