-- ============================================================================
-- Fix pass (2026-12-01): Round 5 audit fixes + Breada's Dec 1 additions
-- ============================================================================
-- Rides on top of the whole chain through 20261201001400_allergy.sql.
-- FILE ONLY in its build — applied at ship time, in manifest order.
--
--   §1  caregiver_interest: the table /caregiver-interest has been
--       writing to since before the chain existed (Round 5 B-E2).
--       Insert-only for app roles (the password_reset pattern);
--       reads are the admin function's, on the service role.
--   §2  THE BLOCKER (Round 5 B-BLOCKER): the sits column guard now
--       freezes Build #5's number-share columns, so the blanket
--       "Caregiver updates her sits" policy can no longer rewrite
--       either side's share state. set_sit_number_share — re-issued
--       with the bypass flag every other owning path raises — is
--       once again the ONLY write path, as build5's header claimed.
--   §3  (in §2's re-issue) set_sit_number_share raises the flag.
--   §4  members_preview anon lane is genuinely opt-in (B-P1): the
--       flag's default flips to false, the view's absent-value
--       reading flips with it, and existing rows reset — under the
--       old default-true regime every stored TRUE was a silent
--       default, never an affirmative opt-in, so nobody who chose
--       visibility loses it; they re-check one Settings box.
--       Signed-in name resolution is untouched (batch1's design).
--   §5  waitlist: travel interest (Breada, Dec 1) — an optional
--       checkbox + a US ZIP — and confirmation_emailed_at, the
--       claim stamp the waitlist-confirmation function now gates
--       on (one confirmation per real signup, ever).
--   §6  Endorsement Lane B email gate (B-B3): the insert trigger
--       still fires, but one endorser can no longer mail the world
--       — a per-endorser cap of 5 Lane B notification emails per
--       rolling 24 hours, counted on the function's own sent
--       stamp. (Per-pair spam was already impossible: the
--       (endorser_id, recipient_email) unique index predates us.)
--   §7  Reliability followup, re-issued with two changes: a sitter
--       no-show flags for review IMMEDIATELY (settled Dec 1 — the
--       record stays flat, cancels still pool to the threshold),
--       and the family-facing reopen notices speak in company
--       voice ("the Opeari team has been alerted").
--   §8  kids.allergy_details comment catches up with the fix pass:
--       watch_for / action_steps — the family's own emergency
--       plan words (item 12: parents author the plan, Opeari
--       prompts for it and displays it; the platform authors no
--       medical steps).
--
-- Out-of-band config: NONE new.
-- ============================================================================

-- ── §1 ── caregiver_interest ─────────────────────────────────────
create table if not exists public.caregiver_interest (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    first_name text not null,
    last_name text not null,
    email text not null,
    zip text,
    role text,
    experience text,
    notes text,
    status text not null default 'new'
);

-- One row per email address, case-insensitive — the form's
-- "you're already on the list" state keys off this 23505.
create unique index if not exists caregiver_interest_email_key
    on public.caregiver_interest (lower(email));
create index if not exists caregiver_interest_created_idx
    on public.caregiver_interest (created_at desc);

alter table public.caregiver_interest enable row level security;

-- Insert only, with a sane shape (the password_reset pattern).
drop policy if exists "Anyone may leave caregiver interest" on public.caregiver_interest;
create policy "Anyone may leave caregiver interest"
    on public.caregiver_interest for insert to anon, authenticated
    with check (
        email is not null
        and length(btrim(email)) between 5 and 254
        and btrim(email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
        and length(btrim(first_name)) between 1 and 80
        and length(btrim(last_name)) between 1 and 80
        and (zip is null or btrim(zip) ~ '^[0-9]{5}$')
    );

drop policy if exists "Admin full access" on public.caregiver_interest;
create policy "Admin full access"
    on public.caregiver_interest for all to service_role
    using (true) with check (true);

revoke select, update, delete on table public.caregiver_interest from anon, authenticated;
grant insert on table public.caregiver_interest to anon, authenticated;
grant all on table public.caregiver_interest to service_role;

comment on table public.caregiver_interest is
    'Fix pass: submissions from the public /caregiver-interest page (the Facebook-group sitter door). Insert-only for app roles; Breada reads them in the admin queue via get-waitlist.';

-- ── §2 ── The guard freezes the number-share columns ─────────────
-- Wave 2 §6's guard as last re-issued by the reliability build §7,
-- with exactly two more frozen columns: Build #5's share pair.
-- set_sit_number_share (§3) is their owning path and raises the
-- bypass; service-role writers carry no auth.uid() and pass, as
-- before. Every legitimate caregiver write (arrival, end-of-care
-- summary, the number-share toggle through the RPC) is unaffected.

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
           or new.family_number_shared_until is distinct from old.family_number_shared_until
           or new.caregiver_number_shared_until is distinct from old.caregiver_number_shared_until
           or new.sit_date is distinct from old.sit_date
           or (new.status = 'cancelled' and old.status is distinct from 'cancelled') then
            raise exception 'these booking fields are managed by Opeari and cannot be changed directly';
        end if;
    end if;
    return new;
end;
$$;;

-- §3's function: Build #5's body, unchanged but for the
-- set_config line its update now needs under the §2 guard.
create or replace function public.set_sit_number_share(p_sit_id uuid, p_share boolean)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sit public.sits%rowtype;
  v_until timestamptz;
  v_phone text;
begin
  if auth.uid() is null then
    raise exception 'Unauthorized';
  end if;

  select * into v_sit from public.sits where id = p_sit_id;
  if not found then
    raise exception 'Booking not found';
  end if;

  if v_sit.status not in ('confirmed', 'in_progress') then
    raise exception 'Number sharing is only available for a confirmed booking';
  end if;

  if auth.uid() <> v_sit.family_member_id
     and auth.uid() <> v_sit.caregiver_member_id then
    raise exception 'Not a participant in this booking';
  end if;

  if p_share then
    select phone into v_phone from public.members where id = auth.uid();
    if coalesce(trim(v_phone), '') = '' then
      raise exception 'Add your phone number in Settings first';
    end if;
    -- End of the care day, household-local time.
    v_until := ((v_sit.sit_date + 1)::timestamp at time zone 'America/Los_Angeles');
  else
    v_until := null;
  end if;

  -- Fix pass: the share columns are frozen for direct writes by
  -- the sits guard; this RPC is their owning path, so it raises
  -- the same transaction-local bypass flag the other owning paths
  -- (cancel_care_booking, report_care_no_show) raise.
  perform set_config('opeari.sits_protected_bypass', '1', true);

  if auth.uid() = v_sit.family_member_id then
    update public.sits
       set family_number_shared_until = v_until
     where id = p_sit_id;
  else
    update public.sits
       set caregiver_number_shared_until = v_until
     where id = p_sit_id;
  end if;

  return v_until;
end;
$$;;

revoke all on function public.set_sit_number_share(uuid, boolean) from public, anon;
grant execute on function public.set_sit_number_share(uuid, boolean) to authenticated;

-- ── §4 ── members_preview: opt-in means opt-in ───────────────────
alter table public.members
    alter column privacy_appear_in_search set default false;

-- Every stored TRUE predates this migration under a default-true
-- regime — a silent default, not a choice. Reset so visibility is
-- something a member turns ON in Settings (the socials pattern).
update public.members
   set privacy_appear_in_search = false
 where privacy_appear_in_search is distinct from false;

-- Batch 1's view + its dependent, recreated identically but for
-- the anon lane's coalesce (true -> false). The drops are NOT
-- cascaded, exactly as batch1 left them: an unknown dependent
-- should fail the rehearsal loudly, not vanish silently.
drop view if exists public.posts_with_author;
drop view if exists public.members_preview;

create view public.members_preview
with (security_invoker = off) as
select
  m.id,
  m.first_name,
  m.role,
  m.neighborhood,
  m.avatar_url,
  left(m.last_name, 1) as last_initial,
  m.is_test,
  m.privacy_show_location
from public.members m
where
  -- G-B (fix pass): anonymous callers see only members who opted
  -- in to appearing in search — and opt-in now means it: the flag
  -- defaults false (migration 20261201001500 §5), so an absent or
  -- never-touched value reads as NOT visible, never as visible.
  (auth.uid() is not null or coalesce(m.privacy_appear_in_search, false))
  -- Item 2: test-account invisibility at the data layer — a test
  -- row surfaces only to itself or to another test account (the
  -- community RPCs' owner.is_test = me_is_test rule, builds
  -- #45/#49 and chunk 2, now in the view as well).
  and (
    not coalesce(m.is_test, false)
    or m.id = auth.uid()
    or exists (
      select 1 from public.members me
      where me.id = auth.uid() and coalesce(me.is_test, false)
    )
  );

grant select on public.members_preview to anon, authenticated, service_role;

create or replace view public.posts_with_author as
 select p.id,
    p.author_id,
    p.type,
    p.content,
    p.context_type,
    p.neighborhood,
    p.created_at,
    jsonb_build_object('first_name', m.first_name, 'role', m.role, 'neighborhood', m.neighborhood) as author
   from public.posts p
     join public.members_preview m on m.id = p.author_id;;

-- ── §5 ── waitlist: travel interest + the confirmation claim ─────
alter table public.waitlist
    add column if not exists travel_interest boolean not null default false,
    add column if not exists travel_zip text,
    add column if not exists confirmation_emailed_at timestamptz;

comment on column public.waitlist.travel_zip is
    'Fix pass (Breada, Dec 1): where this member would use Opeari while traveling — a US ZIP code only, stored when travel_interest is set.';
comment on column public.waitlist.confirmation_emailed_at is
    'Fix pass: stamped by send-waitlist-confirmation when it sends — the gate that keeps the function from mailing arbitrary addresses (one confirmation per real signup).';

-- ── §6 ── Lane B endorsement email: a per-endorser daily cap ─────
-- Build #1's trigger function, re-issued with the cap check before
-- the pg_net post. Warn-and-skip, like every hook in this chain:
-- the endorsement itself is never blocked, only the email.
create or replace function public.fire_endorsement_email()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
declare
    v_url text;
    v_secret text;
    v_sent_24h int;
begin
    select value into v_url from public.private_config where key = 'endorsement_email_function_url';
    select value into v_secret from public.private_config where key = 'endorsement_email_secret';
    if v_url is null or v_secret is null then
        raise warning 'build1: endorsement email config missing - skipping send for endorsement %', new.id;
        return new;
    end if;

    -- Fix pass gate (Round 5 B-B3): Lane B mails an arbitrary
    -- address on the endorser's say-so. One endorser gets at most
    -- 5 of these emails per rolling 24 hours — counted on the
    -- function's own sent stamp — which keeps a member referring
    -- their real sitters untouched and starves a spam run.
    select count(*) into v_sent_24h
      from public.endorsements e
     where e.endorser_id = new.endorser_id
       and e.notification_email_sent_at > now() - interval '24 hours';
    if v_sent_24h >= 5 then
        raise warning 'fixpass: Lane B endorsement email cap reached for endorser % - skipping send for endorsement %', new.endorser_id, new.id;
        return new;
    end if;

    perform net.http_post(
        url := v_url,
        body := jsonb_build_object('endorsementId', new.id),
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-internal-secret', v_secret
        ),
        timeout_milliseconds := 15000
    );
    return new;
exception when others then
    -- A failed email hook must never block the endorsement itself.
    raise warning 'build1: endorsement email hook failed for endorsement %: %', new.id, sqlerrm;
    return new;
end;
$$;

-- ── §7 ── Reliability followup: no-show flags at once; company voice ──
-- The reliability build's function, re-issued with the flag
-- condition widened for sitter_no_show only, the operator alert
-- saying so, and the two family-facing reopen notices in company
-- voice. Everything else is byte-identical to 20261201001300 §6.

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
                                  || ', and the Opeari team has been alerted.'
                             else v_subject_label || ' did not arrive for the care on ' || v_when
                                  || '. Your need is live again for ' || v_audience
                                  || ', and the Opeari team has been alerted.'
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
$$;;

-- ── §8 ── allergy_details: the family's plan words ───────────────
comment on column public.kids.allergy_details is
    'Per-allergen structure beside allergies[]/allergy_notes: [{allergen, severity (mild|moderate|severe), safe_forms, avoid_forms, watch_for, action_steps}]. watch_for/action_steps are the FAMILY''S OWN emergency plan words (fix pass item 12) — Opeari prompts for them and displays them attributed to the family; it authors no medical steps. Additive only — never replaces the family''s free-text note.';
