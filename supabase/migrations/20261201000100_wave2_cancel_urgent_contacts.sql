-- ============================================================================
-- Wave 2 (2026-12-01): cancel path, urgent channel, second emergency contact
-- ============================================================================
-- From the fresh-eyes audits, round 2 (the worst day): a confirmed
-- booking could not be cancelled by either side, a no-show left no
-- data, a mid-care emergency was a "Note" with in-app-only delivery,
-- and the emergency packet was one person deep.
--
-- This migration is FILE ONLY in its build — it is applied at ship
-- time, and every client change in the same bundle fails soft until
-- it lands (guarded reads, best-effort writes, RPC errors surfaced
-- as plain messages).
--
--   1. sits gains the cancellation record (who / when / note) and the
--      no-show record (who reported / when). The 'cancelled' status
--      itself already exists in sits_status_check.
--   2. cancel_care_booking + report_care_no_show RPCs — SECURITY
--      DEFINER, mirroring confirm_care's access model (build #29):
--      the family creator and the caregiver act directly; a co-parent
--      needs 'full' on the booking's request (bookings with no linked
--      request keep the pre-#29 default of 'full'). Both RPCs notify
--      the other side server-side (the share_care_with pattern), so
--      the notice exists even if the acting client closes at once.
--      Cancellation NEVER deletes the booking — the row stays as the
--      record, status 'cancelled'.
--   3. sit_updates gains the 'urgent' kind and an email stamp. A
--      trigger on urgent inserts calls the send-urgent-email Netlify
--      function via pg_net — the build #41 pattern, so the email
--      hangs off the data, not the sitter's possibly-stale session.
--      The function URL + secret live in private_config, inserted
--      out-of-band; the trigger skips quietly when unconfigured.
--      SMS is deliberately NOT wired: no provider exists yet. When
--      one is chosen, the send slots into send-urgent-email beside
--      the Resend call (marked in that file) — no schema change.
--   5. (Port addition, 2026-12-01) A cancellation EMAIL on top of
--      §2a's in-app notice — DB trigger + pg_net + a Netlify function,
--      carrying the cancelling party's phone number under the
--      booked-counterpart exception. See §5 at the foot of this file.
--   4. A second emergency contact (name / phone / relationship) on
--      the family home/packet model: members (the live read path —
--      the care page and the Settings editor read the member row)
--      and households (the stage-1 shared family record, guarded so
--      this migration is safe whatever order the households paperwork
--      lands in).
-- ============================================================================

-- ── 1 ── sits: cancellation + no-show record ───────────────────────
alter table public.sits
    add column if not exists cancelled_by uuid references public.members(id) on delete set null,
    add column if not exists cancelled_at timestamptz,
    add column if not exists cancellation_note text,
    add column if not exists no_show_reported_by uuid references public.members(id) on delete set null,
    add column if not exists no_show_reported_at timestamptz;

-- Display name the way share_care_with writes it: first name + last
-- initial ("Khamarie S."), 'A member' when neither is on file.
create or replace function public.wave2_member_label(p_member_id uuid)
returns text
language sql
stable
as $$
    select case
             when nullif(btrim(m.first_name), '') is not null
                  and nullif(btrim(m.last_name), '') is not null
               then btrim(m.first_name) || ' ' || left(btrim(m.last_name), 1) || '.'
             when nullif(btrim(m.first_name), '') is not null
               then btrim(m.first_name)
             else 'A member'
           end
      from public.members m
     where m.id = p_member_id;
$$;

-- ── 2a ── Cancel a confirmed booking ───────────────────────────────
-- Only 'confirmed' bookings cancel: once care has started, ending it
-- is the summary flow's job, and a completed day is history. The
-- booking row is never deleted — status carries the outcome and the
-- cancelled_* columns carry who, when, and the note they left.
create or replace function public.cancel_care_booking(
    p_sit_id uuid, p_note text default null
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
    v_note text;
    v_recipient uuid;
begin
    select * into v_sit from public.sits where id = p_sit_id;
    if not found then
        raise exception 'care session not found';
    end if;
    if v_sit.status <> 'confirmed' then
        raise exception 'only a confirmed booking can be cancelled';
    end if;

    if auth.uid() = v_sit.caregiver_member_id
       or auth.uid() = v_sit.family_member_id then
        null; -- a principal on the booking
    elsif v_sit.co_parent_member_id is not null
          and auth.uid() = v_sit.co_parent_member_id then
        v_access := coalesce(
            (select cn.co_parent_access
               from public.care_needs cn
              where cn.id = v_sit.care_need_id),
            'full');
        if v_access <> 'full' then
            raise exception 'your access level does not include cancelling this care';
        end if;
    else
        raise exception 'only someone on this care can cancel it';
    end if;

    v_note := nullif(btrim(coalesce(p_note, '')), '');

    -- §6's column guard lets this RPC — and only RPCs that raise
    -- this transaction-local flag — move the cancellation fields.
    perform set_config('opeari.sits_protected_bypass', '1', true);

    update public.sits
       set status = 'cancelled',
           cancelled_by = auth.uid(),
           cancelled_at = now(),
           cancellation_note = v_note,
           updated_at = now()
     where id = p_sit_id;

    -- Notify the other side: a caregiver cancelling tells BOTH
    -- parents; the family side cancelling tells the caregiver.
    v_name := coalesce(public.wave2_member_label(auth.uid()), 'Someone on this care');
    v_when := to_char(v_sit.sit_date, 'Dy, Mon FMDD');
    foreach v_recipient in array (
        case when auth.uid() = v_sit.caregiver_member_id
             then array[v_sit.family_member_id, v_sit.co_parent_member_id]
             else array[v_sit.caregiver_member_id]
        end
    ) loop
        if v_recipient is not null and v_recipient <> auth.uid() then
            insert into public.notifications
                (user_id, from_user_id, type, title, body, care_need_id, link)
            values (
                v_recipient,
                auth.uid(),
                'village_update',
                'Care cancelled',
                v_name || ' cancelled the care on ' || v_when || '.'
                    || coalesce(' Their note: "' || v_note || '"', ''),
                v_sit.care_need_id,
                '/sits/' || p_sit_id::text
            );
        end if;
    end loop;
end;
$$;
revoke execute on function public.cancel_care_booking(uuid, text) from public, anon;
grant execute on function public.cancel_care_booking(uuid, text) to authenticated;

-- ── 2b ── Report a no-show ─────────────────────────────────────────
-- Minimal by design: a stored flag + who reported it + when, and a
-- notice to the other side. The first report sticks — a second tap
-- (or the other side reporting back) never overwrites who spoke
-- first. Eligibility: the booking is still 'confirmed', arrival was
-- never confirmed, and the scheduled start has passed (read in the
-- product's home timezone, America/Los_Angeles — members.timezone
-- defaults to 'PT' and care times are stored as local wall times).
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
        v_access := coalesce(
            (select cn.co_parent_access
               from public.care_needs cn
              where cn.id = v_sit.care_need_id),
            'full');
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

    update public.sits
       set no_show_reported_by = auth.uid(),
           no_show_reported_at = now(),
           updated_at = now()
     where id = p_sit_id;

    v_name := coalesce(public.wave2_member_label(auth.uid()), 'Someone on this care');
    v_when := to_char(v_sit.sit_date, 'Dy, Mon FMDD');
    foreach v_recipient in array (
        case when auth.uid() = v_sit.caregiver_member_id
             then array[v_sit.family_member_id, v_sit.co_parent_member_id]
             else array[v_sit.caregiver_member_id]
        end
    ) loop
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

-- ── 3 ── sit_updates: the urgent kind + its email stamp ────────────
-- The kind list is build #21's list PLUS 'urgent' — 'diaper' (added
-- by build #21 and posted by the client today) must stay in the
-- re-added CHECK or every diaper post breaks the day this lands
-- (delta audit blocker 1).
alter table public.sit_updates
    drop constraint if exists sit_updates_kind_check;
alter table public.sit_updates
    add constraint sit_updates_kind_check
    check (kind = any (array[
        'arrival', 'photo', 'meal', 'nap', 'activity', 'note', 'summary',
        'diaper', 'urgent'
    ]));
alter table public.sit_updates
    add column if not exists urgent_email_sent_at timestamptz;

-- The urgent-email hook (build #41's fire_summary_email, sibling):
-- hangs the send off the INSERT itself, gated by an internal secret
-- the browser never sees. Missing config skips with a warning — an
-- unconfigured hook must never block posting an urgent update.
create or replace function public.fire_urgent_email()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
declare
    v_url text;
    v_secret text;
begin
    select value into v_url from public.private_config where key = 'urgent_email_function_url';
    select value into v_secret from public.private_config where key = 'urgent_email_secret';
    if v_url is null or v_secret is null then
        raise warning 'wave2: urgent email config missing - skipping send for update %', new.id;
        return new;
    end if;
    perform net.http_post(
        url := v_url,
        body := jsonb_build_object('updateId', new.id),
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-internal-secret', v_secret
        ),
        timeout_milliseconds := 15000
    );
    return new;
exception when others then
    -- A failed email hook must never block the update itself.
    raise warning 'wave2: urgent email hook failed for update %: %', new.id, sqlerrm;
    return new;
end;
$$;

drop trigger if exists sit_updates_urgent_email_trigger on public.sit_updates;
create trigger sit_updates_urgent_email_trigger
    after insert on public.sit_updates
    for each row
    when (new.kind = 'urgent' and new.urgent_email_sent_at is null)
    execute function public.fire_urgent_email();

-- ── 4 ── Second emergency contact ──────────────────────────────────
alter table public.members
    add column if not exists emergency_contact_2_name text,
    add column if not exists emergency_contact_2_phone text,
    add column if not exists emergency_contact_2_relationship text;

-- The shared family record carries the same packet (stage 1). Its
-- creating migration is not in this branch's chain, so guard on the
-- table existing — the columns land whenever both have run.
do $$
begin
    if exists (
        select 1 from information_schema.tables
         where table_schema = 'public' and table_name = 'households'
    ) then
        alter table public.households
            add column if not exists emergency_contact_2_name text,
            add column if not exists emergency_contact_2_phone text,
            add column if not exists emergency_contact_2_relationship text;
    end if;
end;
$$;

-- ── 5 ── Cancellation email (port, 2026-12-01) ─────────────────────
-- Breada's call in the port review: a cancellation is time-critical,
-- so on top of the RPC's in-app notification (§2a) the other party
-- gets an EMAIL, server-side — the same DB-trigger / pg_net /
-- Netlify-function pattern as §3's urgent email and build #41's
-- summary email, never a client-side send (a client that closes
-- mid-cancel must not be able to lose the message).
--
-- The hook hangs off the status transition itself, so it fires
-- however the booking reaches 'cancelled'. The stamp column makes
-- the send idempotent, mirroring urgent_email_sent_at.
--
-- The email includes the CANCELLING party's phone number — the
-- booked-counterpart exception Breada approved (2026-12-01):
-- numbers stay hidden pre-booking, but a confirmed booking's
-- urgent/cancellation emails carry the sender's number, because
-- those are the moments the other side may need to actually call.
-- (The same exception was added to send-urgent-email in this port.)
alter table public.sits
    add column if not exists cancellation_email_sent_at timestamptz;

create or replace function public.fire_cancellation_email()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
declare
    v_url text;
    v_secret text;
begin
    select value into v_url from public.private_config where key = 'cancellation_email_function_url';
    select value into v_secret from public.private_config where key = 'cancellation_email_secret';
    if v_url is null or v_secret is null then
        raise warning 'port: cancellation email config missing - skipping send for booking %', new.id;
        return new;
    end if;
    perform net.http_post(
        url := v_url,
        body := jsonb_build_object('sitId', new.id),
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-internal-secret', v_secret
        ),
        timeout_milliseconds := 15000
    );
    return new;
exception when others then
    -- A failed email hook must never block the cancellation itself.
    raise warning 'port: cancellation email hook failed for booking %: %', new.id, sqlerrm;
    return new;
end;
$$;

drop trigger if exists sits_cancellation_email_trigger on public.sits;
create trigger sits_cancellation_email_trigger
    after update of status on public.sits
    for each row
    when (new.status = 'cancelled'
          and old.status is distinct from 'cancelled'
          and new.cancellation_email_sent_at is null)
    execute function public.fire_cancellation_email();

-- ── 6 ── sits column guard (delta audit blocker 2) ─────────────────
-- sit_core's "Caregiver updates her sits" policy is a blanket UPDATE
-- with no column restrictions, and through it the caregiver could
-- defeat three of this package's own controls in one direct update:
-- mint herself a permanent summary share token (token + NULL expiry,
-- defeating Wave 1 §4), cancel with cancelled_by forged to the
-- parent (the §5 trigger then emails the sitter that the PARENT
-- cancelled, carrying the parent's number) or pre-stamp
-- cancellation_email_sent_at to suppress the real email, and push
-- sit_date forward to hold the Wave 1 access window open forever.
--
-- The guard freezes exactly those fields for direct authenticated
-- writes: the share token trio, the cancellation attribution/stamp
-- fields, sit_date, and any direct move into 'cancelled'. The fields
-- still move through the paths that own them — create/revoke
-- summary share (Wave 1 §4) and cancel_care_booking (§2a) raise a
-- transaction-local bypass flag before their updates; service-role
-- writers (the email functions stamping their sends, the account
-- purge) carry no auth.uid() and pass. Every legitimate caregiver
-- write the client makes today — arrival (arrived_at + status) and
-- the end-of-care summary (summary fields + status + ended_at) —
-- touches none of the frozen fields and is unaffected.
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
           or new.sit_date is distinct from old.sit_date
           or (new.status = 'cancelled' and old.status is distinct from 'cancelled') then
            raise exception 'these booking fields are managed by Opeari and cannot be changed directly';
        end if;
    end if;
    return new;
end;
$$;

drop trigger if exists sits_guard_protected_columns on public.sits;
create trigger sits_guard_protected_columns
    before update on public.sits
    for each row execute function public.sits_guard_protected_columns();
