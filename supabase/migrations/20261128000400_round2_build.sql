-- Round-2 build (2026-11-28): request rebuild + co-parent + rate/title/kind.
-- Additive only. Legacy rows keep rendering via code-level fallbacks.

alter table public.care_needs add column if not exists title text;
alter table public.care_needs add column if not exists kind text;
alter table public.care_needs add column if not exists mothers_helper boolean not null default false;
alter table public.care_needs add column if not exists hourly_rate numeric(6,2);
alter table public.care_needs add column if not exists co_parent_member_id uuid references public.members(id) on delete set null;

alter table public.sits add column if not exists co_parent_member_id uuid references public.members(id) on delete set null;

-- Co-parent can read the sit
drop policy if exists "Sit participants can view their sits" on public.sits;
create policy "Sit participants can view their sits" on public.sits
  for select using (
    auth.uid() = family_member_id
    or auth.uid() = caregiver_member_id
    or auth.uid() = co_parent_member_id
  );

-- Co-parent can read the sit's updates
drop policy if exists "Sit participants can view updates" on public.sit_updates;
create policy "Sit participants can view updates" on public.sit_updates
  for select using (
    exists (
      select 1 from public.sits s
      where s.id = sit_updates.sit_id
        and (s.family_member_id = auth.uid()
          or s.caregiver_member_id = auth.uid()
          or s.co_parent_member_id = auth.uid())
    )
  );

-- Co-parent can read the family's kids rows for a sit they are shared on
drop policy if exists "kids_select_for_sit_coparent" on public.kids;
create policy "kids_select_for_sit_coparent" on public.kids
  for select using (
    exists (
      select 1 from public.sits s
      where s.family_member_id = kids.user_id
        and s.co_parent_member_id = auth.uid()
    )
  );
