-- Fix pass (2026-11-28, post round-2 human-lens review). Additive only.
--
-- Fix 1: member profile Children section. The kids table's RLS only lets
-- the owner (and sit participants) read rows, so a connected member's
-- profile view got zero kids rows and fell back to members.kids_ages —
-- an array of AGES that the UI misread as birth years ("2024 years old").
-- This view is the single display read path for profile children: it
-- exposes only display fields, gated exactly like members_connected
-- (the member themselves, or an accepted connection). The kids table
-- remains the one source of truth.
create or replace view public.member_kids_display as
select
  k.id,
  k.user_id,
  k.first_name,
  k.name,
  k.birthday,
  k.birth_year,
  k.birth_month,
  k.gender
from public.kids k
where k.user_id = auth.uid()
   or exists (
     select 1
     from public.connections c
     where c.status = 'accepted'
       and ((c.requester_id = auth.uid() and c.recipient_id = k.user_id)
         or (c.requester_id = k.user_id and c.recipient_id = auth.uid()))
   );

grant select on public.member_kids_display to authenticated;

-- Fix 5: capture the children's display line (names + ages, e.g.
-- "Kit, 2") on the care need itself at creation time. Caregivers cannot
-- read kids rows before accepting (RLS, by design), so the agreed sitter
-- preview (names + ages) must travel with the need. Legacy needs have
-- NULL here and keep rendering names from the notes line.
alter table public.care_needs add column if not exists children_display text;
