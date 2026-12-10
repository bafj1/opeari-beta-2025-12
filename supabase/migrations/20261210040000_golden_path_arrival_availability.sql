-- ══ Dec 10 golden-path fixes: care starts at arrival, and the
-- caregiver profile's availability copy follows its source ══
--
-- §1 Availability. Recurring availability has one editor and one
-- source of truth: members.schedule / members.availability_days,
-- written by Settings ▸ Availability (SchedulePanel); the
-- caregiver preference intake documents exactly that and no
-- control anywhere edits caregiver_profiles.availability_days.
-- But community_need_previews' schedule_fit and the discovery
-- read use the profile copy, which nothing ever filled — so a
-- Saturday caregiver read as no fit for a Saturday need
-- (caregiver_profiles.availability_days = [] beside a correct
-- members.schedule). This makes the copy derived in the
-- database, using the app's one canonical derivation
-- (availabilityDaysOf: schedule.days when present, else the
-- availability_days array):
--   * a members trigger syncs the profile copy whenever the
--     source changes (including clearing it);
--   * a profile-insert trigger seeds the copy when a profile is
--     created after a schedule already exists;
--   * a one-time backfill fills only EMPTY copies from a
--     non-empty source. No non-empty profile value is touched
--     (at writing time neither staging nor production held a
--     single non-empty copy, aggregate-checked).
-- No score/ranking CODE or copy changes — but ranking OUTPUT
-- does change, deliberately: community_need_previews orders by
-- tier, then schedule_fit desc, so filling the copy makes
-- community needs fit-first for caregivers (and discovery /
-- Opportunities reads see the same corrected days).
--
-- §2 Arrival. The product's existing timing is that arrival
-- opens 10 minutes before the start and confirming arrival is
-- what puts care in progress; the header's End care action
-- already read it that way, but the Care Updates composer and
-- end-of-care form rendered on any confirmed booking, and the
-- database accepted updates and completion with no arrival at
-- all. The client now gates those surfaces; this is the same
-- rule where it cannot be skipped:
--   * sit_updates INSERT requires an arrival on an open booking
--     (the completed-booking summary exception is unchanged,
--     word for word);
--   * a direct (signed-in, non-RPC) write cannot newly end care,
--     or complete a booking that has no recorded end, while
--     arrived_at is null;
--   * nor newly stamp arrived_at once care_ended_at is already
--     set (round-2 verifier fix: arrival after the family
--     recorded the end would set in_progress, post an arrival
--     update and notify the family days later). No RPC writes
--     arrived_at (grep-verified across migrations/src/netlify;
--     SitPage confirmArrival is the only writer), and the retro
--     summary path completes without stamping arrival, so this
--     breaks no RPC/retro flow. No upper bound for a long-past
--     confirmed sit with no recorded end — product call, queued.
-- What this deliberately does NOT break: late arrival on a
-- booking with no recorded end, the family recording an
-- end themselves (record_care_end_by_family raises the existing
-- bypass flag, and the caregiver's summary after that recorded
-- end still completes the booking), cancellations and no-shows
-- (RPCs, bypassed), and service-role writers (no auth.uid()).
-- The clock itself (10 minutes before a local wall-time start)
-- stays a client rule: sit_date/start_time are local wall time
-- and the database does not guess a member's zone for gating.
--
-- Idempotent: functions are create-or-replace, triggers and the
-- policy are dropped first, and the backfill only fills empties.

-- ── §1a The one derivation ────────────────────────────────────
create or replace function public.derived_availability_days(
    p_schedule jsonb,
    p_days text[]
) returns text[]
language sql
immutable
set search_path = public
as $$
  select case
    when jsonb_typeof(p_schedule -> 'days') = 'array'
         and jsonb_array_length(p_schedule -> 'days') > 0
      then (select coalesce(array_agg(lower(d)), '{}'::text[])
              from jsonb_array_elements_text(p_schedule -> 'days') d)
    else coalesce(
      (select array_agg(lower(d)) from unnest(p_days) d),
      '{}'::text[])
  end;
$$;

revoke all on function public.derived_availability_days(jsonb, text[]) from public, anon, authenticated;
grant execute on function public.derived_availability_days(jsonb, text[]) to service_role;

-- ── §1b Sync on every source change ───────────────────────────
create or replace function public.sync_caregiver_availability()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    update public.caregiver_profiles cp
       set availability_days = public.derived_availability_days(new.schedule, new.availability_days)
     where cp.user_id = new.id
       and cp.availability_days is distinct from
           public.derived_availability_days(new.schedule, new.availability_days);
    return new;
end;
$$;

revoke all on function public.sync_caregiver_availability() from public, anon, authenticated;

drop trigger if exists members_sync_caregiver_availability on public.members;
create trigger members_sync_caregiver_availability
    after insert or update of schedule, availability_days on public.members
    for each row execute function public.sync_caregiver_availability();

-- A profile created after the schedule exists starts in sync.
create or replace function public.seed_caregiver_availability()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_days text[];
begin
    select public.derived_availability_days(m.schedule, m.availability_days)
      into v_days
      from public.members m where m.id = new.user_id;
    if v_days is not null and cardinality(v_days) > 0 then
        new.availability_days := v_days;
    end if;
    return new;
end;
$$;

revoke all on function public.seed_caregiver_availability() from public, anon, authenticated;

drop trigger if exists caregiver_profiles_seed_availability on public.caregiver_profiles;
create trigger caregiver_profiles_seed_availability
    before insert on public.caregiver_profiles
    for each row execute function public.seed_caregiver_availability();

-- ── §1c Backfill: empty copies only ───────────────────────────
update public.caregiver_profiles cp
   set availability_days = public.derived_availability_days(m.schedule, m.availability_days)
  from public.members m
 where m.id = cp.user_id
   and coalesce(cardinality(cp.availability_days), 0) = 0
   and cardinality(public.derived_availability_days(m.schedule, m.availability_days)) > 0;

-- ── §2a Care Updates require an arrival ───────────────────────
-- Identical to 20261209010000 except the open-booking branch
-- now also requires arrived_at. The arrival update itself is
-- inserted after the arrival write, so it passes.
drop policy if exists "Caregiver writes sit updates" on public.sit_updates;
create policy "Caregiver writes sit updates"
  on public.sit_updates
  for insert to authenticated
  with check (
    auth.uid() = author_member_id
    and exists (
      select 1 from public.sits s
      where s.id = sit_updates.sit_id
        and s.caregiver_member_id = auth.uid()
        and (
          (s.status in ('confirmed', 'in_progress') and s.arrived_at is not null)
          or (
            sit_updates.kind = 'summary'
            and s.status = 'completed'
            and not public.sit_has_summary(s.id)
          )
        )
    )
  );

-- ── §2b No direct end/completion without an arrival, and no
--        arrival after a recorded end ─────────────────────────
create or replace function public.sits_arrival_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if auth.uid() is not null
       and coalesce(current_setting('opeari.sits_protected_bypass', true), '') <> '1'
       and old.arrived_at is null
       and new.arrived_at is null
       and (
         (old.care_ended_at is null and new.care_ended_at is not null)
         or (new.status = 'completed' and old.status is distinct from 'completed'
             and old.care_ended_at is null)
       ) then
        raise exception 'care cannot be ended before arrival is confirmed';
    end if;
    if auth.uid() is not null
       and coalesce(current_setting('opeari.sits_protected_bypass', true), '') <> '1'
       and old.arrived_at is null
       and new.arrived_at is not null
       and old.care_ended_at is not null then
        raise exception 'arrival cannot be confirmed after care has ended';
    end if;
    return new;
end;
$$;

revoke all on function public.sits_arrival_guard() from public, anon, authenticated;

drop trigger if exists sits_arrival_guard on public.sits;
create trigger sits_arrival_guard
    before update on public.sits
    for each row execute function public.sits_arrival_guard();
