-- ════════════════════════════════════════════════════════════
-- Temporary caregiver availability (2026-12-11)
--
-- Breada's direction: the weekly schedule (members.schedule)
-- stays the usual pattern. On top of it a caregiver can add
-- dated exceptions — "extra" dates they are available (school
-- breaks, holidays, a family away) and "away" dates they are
-- not — each with an end date, so it expires on its own and
-- never becomes stale standing availability.
--
-- Expiry is by DATE in every reader, not by cleanup job: a row
-- is current only while end_date >= today in America/Los_Angeles
-- (Opeari's community timezone; the database clock is UTC, so
-- current_date would expire a row up to 8 hours early on its
-- last evening). The client (src/lib/tempAvailability.ts) and
-- the admin function (get-temp-availability) compute the same
-- Los Angeles date. Expired rows stay in the table as history
-- and are never shown as current.
--
-- Access: the caregiver reads/writes ONLY their own rows (RLS,
-- authenticated; anon has nothing). There is no member-facing
-- reader for anyone else's exceptions in v1 — the operator
-- reads them through the secret-gated Netlify function on the
-- service role, so extra/away dates are never public and never
-- another member's to browse. No UPDATE policy: a range is
-- deleted and re-added, which keeps every write on the one
-- fully-checked insert path.
--
-- Insert sanity lives in three places, on purpose:
--   * static CHECKs (kind, end >= start, at most 90 days
--     inclusive, note length) — true of a row forever;
--   * the RLS WITH CHECK (own row, caregiver, not already
--     over, ends within a year) — true at insert time only,
--     so it must NOT be a CHECK constraint: an expired row
--     would then fail a restore;
--   * a trigger rejecting overlaps with the caregiver's other
--     ranges, so "extra" and "away" can never both claim a day
--     and the operator never has to guess which one wins.
-- ════════════════════════════════════════════════════════════

create table if not exists public.caregiver_availability_exceptions (
    id uuid primary key default gen_random_uuid(),
    member_id uuid not null references public.members(id) on delete cascade,
    kind text not null check (kind in ('extra', 'away')),
    start_date date not null,
    end_date date not null,
    note text check (note is null or char_length(note) <= 200),
    created_at timestamptz not null default now(),
    constraint caregiver_availability_exceptions_range_check
        check (end_date >= start_date and end_date - start_date < 90)
);

create index if not exists caregiver_availability_exceptions_member_end_idx
    on public.caregiver_availability_exceptions (member_id, end_date);
create index if not exists caregiver_availability_exceptions_end_idx
    on public.caregiver_availability_exceptions (end_date);

alter table public.caregiver_availability_exceptions enable row level security;

-- Supabase default privileges may already have granted the
-- app roles everything; start from nothing, then grant exactly
-- the three verbs the panel uses (no UPDATE at all).
revoke all on public.caregiver_availability_exceptions from public, anon, authenticated;
grant select, insert, delete on public.caregiver_availability_exceptions to authenticated;
grant all on public.caregiver_availability_exceptions to service_role;

-- Own rows only. is_approved_caregiver is the existing
-- caregiver-side signal (role caregiver/both, or a caregiver
-- profile; suspended caregivers excluded).
drop policy if exists "Caregivers read own availability exceptions"
    on public.caregiver_availability_exceptions;
create policy "Caregivers read own availability exceptions"
    on public.caregiver_availability_exceptions
    for select to authenticated
    using (member_id = auth.uid());

drop policy if exists "Caregivers add own availability exceptions"
    on public.caregiver_availability_exceptions;
create policy "Caregivers add own availability exceptions"
    on public.caregiver_availability_exceptions
    for insert to authenticated
    with check (
        member_id = auth.uid()
        and public.is_approved_caregiver(auth.uid())
        and end_date >= (now() at time zone 'America/Los_Angeles')::date
        and end_date <= (now() at time zone 'America/Los_Angeles')::date + 365
    );

drop policy if exists "Caregivers delete own availability exceptions"
    on public.caregiver_availability_exceptions;
create policy "Caregivers delete own availability exceptions"
    on public.caregiver_availability_exceptions
    for delete to authenticated
    using (member_id = auth.uid());

-- Overlap guard. SECURITY DEFINER so the check sees the
-- caregiver's rows regardless of the caller's RLS view (the
-- service role is held to the same rule); it answers nothing
-- and returns no data, so it leaks nothing.
create or replace function public.reject_overlapping_availability_exception()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if exists (
        select 1 from public.caregiver_availability_exceptions e
        where e.member_id = new.member_id
          and e.id <> new.id
          and e.start_date <= new.end_date
          and new.start_date <= e.end_date
    ) then
        raise exception 'availability_exception_overlap'
            using errcode = '23P01';
    end if;
    return new;
end;
$$;

revoke execute on function public.reject_overlapping_availability_exception()
    from public, anon, authenticated;

drop trigger if exists caregiver_availability_exceptions_no_overlap
    on public.caregiver_availability_exceptions;
create trigger caregiver_availability_exceptions_no_overlap
    before insert or update on public.caregiver_availability_exceptions
    for each row execute function public.reject_overlapping_availability_exception();

comment on table public.caregiver_availability_exceptions is
    'Dated extra/away exceptions on top of the weekly schedule (2026-12-11). Current only while end_date >= today in America/Los_Angeles; every reader filters by that date. Own-row RLS; the operator reads via get-temp-availability (secret-gated, service role).';
