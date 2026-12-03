-- S-11 — schedule integrity: the double-booking guard (2026-12-02).
--
-- The verification push proved (staging, real accept path) that a
-- caregiver could end up confirmed for two care sessions whose times
-- overlap, and that two caregivers could both be confirmed for the
-- same need while the need stayed 'open'. No layer checked anything:
-- no DB constraint, no INSERT trigger, an identity-only RLS insert
-- policy, and a client accept path that never read the need's state
-- or the caregiver's other bookings. The one guard that existed —
-- UNIQUE (care_need_id, caregiver_member_id) — only stops the same
-- sitter accepting the same need twice, the one harmless combination.
--
-- This migration adds the database backstop, in two parts:
--
-- 1. sits_schedule_guard (BEFORE INSERT / schedule-or-status UPDATE):
--    raises on the two harmful combinations for a booking entering a
--    live status ('confirmed', 'in_progress'):
--      * opeari_need_already_filled — another live booking already
--        exists for the same need (any caregiver).
--      * opeari_schedule_conflict — the caregiver already holds a
--        live booking whose time range overlaps this one. Ranges are
--        compared as timestamps; an end time at or before its start
--        means the care runs past midnight, so the end lands the
--        next day (the overnight edge, handled explicitly).
--    Competing accepts are serialized with transaction advisory
--    locks — one per need, one per caregiver, always taken in that
--    order — so two accepts racing in the same moment cannot both
--    pass the checks. The function is SECURITY DEFINER because the
--    sits SELECT policy only lets a member see her own bookings; the
--    guard must see every booking to work (the same reason
--    sits_reliability_followup is SECURITY DEFINER).
--
-- 2. sits_need_sync (AFTER INSERT / status UPDATE): keeps the need's
--    status in step with its booking, atomically, whoever created
--    the booking. A live booking landing flips its need
--    'open' -> 'filled' (until now a need only became 'filled' when
--    care COMPLETED, a whole session too late — the second accept
--    raced an 'open' need). When that booking is cancelled, the need
--    returns 'filled' -> 'open'. This trigger's name sorts before
--    sits_reliability_followup on purpose: the reliability followup's
--    reopen path (backups first, family notice) only runs while the
--    need reads 'open', so the need must be back to 'open' before it
--    looks. 'paused' and 'archived' needs are never touched — those
--    states belong to the family.
--
-- No backfill: a need with a live booking corrects itself on the
-- booking's next status transition, and the production census taken
-- with this change showed no open need holding a live booking.
--
-- The client accept path (src/lib/sitActions.ts) checks first and
-- turns both exception tokens into a warm message; this trigger is
-- the guarantee underneath it, not the message.

create or replace function public.sits_schedule_guard()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
    v_new_start timestamp;
    v_new_end   timestamp;
begin
    if new.status not in ('confirmed', 'in_progress') then
        return new;
    end if;
    if new.sit_date is null or new.start_time is null or new.end_time is null then
        return new;
    end if;

    -- Serialize competing accepts: one lock per need, one per
    -- caregiver, always in this order, held until transaction end.
    if new.care_need_id is not null then
        perform pg_advisory_xact_lock(hashtextextended(new.care_need_id::text, 11));
    end if;
    perform pg_advisory_xact_lock(hashtextextended(new.caregiver_member_id::text, 23));

    -- One live booking per need.
    if new.care_need_id is not null and exists (
        select 1
          from public.sits s
         where s.care_need_id = new.care_need_id
           and s.id <> new.id
           and s.status in ('confirmed', 'in_progress')
    ) then
        raise exception 'opeari_need_already_filled' using errcode = 'P0001';
    end if;

    -- One place at a time per caregiver.
    v_new_start := new.sit_date + new.start_time;
    v_new_end   := new.sit_date + new.end_time
        + case when new.end_time <= new.start_time
               then interval '1 day' else interval '0 seconds' end;

    if exists (
        select 1
          from public.sits s
         where s.caregiver_member_id = new.caregiver_member_id
           and s.id <> new.id
           and s.status in ('confirmed', 'in_progress')
           and s.sit_date is not null
           and s.start_time is not null
           and s.end_time is not null
           and v_new_start < (s.sit_date + s.end_time
               + case when s.end_time <= s.start_time
                      then interval '1 day' else interval '0 seconds' end)
           and (s.sit_date + s.start_time) < v_new_end
    ) then
        raise exception 'opeari_schedule_conflict' using errcode = 'P0001';
    end if;

    return new;
end;
$$;

drop trigger if exists sits_schedule_guard on public.sits;
create trigger sits_schedule_guard
    before insert or update of status, sit_date, start_time, end_time, caregiver_member_id, care_need_id
    on public.sits
    for each row execute function public.sits_schedule_guard();

create or replace function public.sits_need_sync()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
    if new.care_need_id is null then
        return new;
    end if;

    if new.status in ('confirmed', 'in_progress')
       and (tg_op = 'INSERT' or old.status is distinct from new.status) then
        -- A live booking landed: the need is filled from this
        -- moment, not from the end of the care session.
        update public.care_needs
           set status = 'filled', updated_at = now()
         where id = new.care_need_id
           and status = 'open';
    elsif tg_op = 'UPDATE'
       and new.status = 'cancelled'
       and old.status is distinct from 'cancelled' then
        -- The booking that filled the need is gone: the need is
        -- open again. (Runs before sits_reliability_followup, whose
        -- reopen path requires the need to read 'open'.)
        update public.care_needs
           set status = 'open', updated_at = now()
         where id = new.care_need_id
           and status = 'filled';
    end if;

    return new;
end;
$$;

drop trigger if exists sits_need_sync on public.sits;
create trigger sits_need_sync
    after insert or update of status
    on public.sits
    for each row execute function public.sits_need_sync();
