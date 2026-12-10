-- ══ Fix: Care Updates writes blocked by a self-referencing RLS policy ══
--
-- The Dec 1 wave-1 migration (20261201000000) rewrote the INSERT policy
-- "Caregiver writes sit updates" on public.sit_updates so its WITH CHECK
-- contains a NOT EXISTS subquery against public.sit_updates itself (the
-- "no summary yet" test). A policy that references its own table makes
-- Postgres raise 42P17 (infinite recursion detected in policy) on EVERY
-- insert, so since Dec 1 no caregiver has been able to post any Care
-- Update (arrival, meal, nap, activity, note, photo, ...) and the
-- end-of-care summary insert fails the same way. Found by the Dec 9
-- golden-path rehearsal on staging and confirmed in production.
--
-- The fix preserves the wave-1 behavior exactly — same author check,
-- same caregiver check, same status rules, same single exception: one
-- summary insert on a completed booking that has no summary yet:
--
--   1. The "summary already exists" test moves into a SECURITY DEFINER
--      helper, public.sit_has_summary(uuid). It runs as the function
--      owner, so its read of sit_updates does not re-enter the table's
--      policies and cannot recurse.
--   2. A partial unique index makes "at most one summary per sit" a
--      hard database invariant for every writer (including paths that
--      bypass RLS), closing the check-then-insert race the policy test
--      alone leaves open. A second summary is rejected either way.
--   3. The policy is recreated identical except that the self-referencing
--      subquery is replaced by the helper call.

create or replace function public.sit_has_summary(p_sit_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.sit_updates
    where sit_id = p_sit_id
      and kind = 'summary'
  );
$$;

revoke all on function public.sit_has_summary(uuid) from public;
-- Supabase default privileges also attach an explicit EXECUTE grant to
-- the anon role on new functions; revoke it explicitly so the helper is
-- callable only by signed-in members (through the policy) and the
-- service role. (Verifier catch, Dec 9.)
revoke execute on function public.sit_has_summary(uuid) from anon;
grant execute on function public.sit_has_summary(uuid) to authenticated;
grant execute on function public.sit_has_summary(uuid) to service_role;

create unique index if not exists sit_updates_one_summary_per_sit
  on public.sit_updates (sit_id)
  where kind = 'summary';

drop policy if exists "Caregiver writes sit updates" on public.sit_updates;
create policy "Caregiver writes sit updates" on public.sit_updates
  for insert to authenticated
  with check (
    auth.uid() = author_member_id
    and exists (
      select 1 from public.sits s
      where s.id = sit_updates.sit_id
        and s.caregiver_member_id = auth.uid()
        and (
          s.status in ('confirmed', 'in_progress')
          or (
            sit_updates.kind = 'summary'
            and s.status = 'completed'
            and not public.sit_has_summary(s.id)
          )
        )
    )
  );
