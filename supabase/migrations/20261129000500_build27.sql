-- Build #27 — Security: close the members-table P0 and its sibling holes.
--
-- A. Base `members` SELECT: drop the USING(true) "for matching" policy.
--    A member can read in full only (1) their own row (existing
--    members_select_own) and (2) the family/caregiver rows of bookings
--    they participate in (family, caregiver, or co-parent) — the one
--    legitimate cross-member full read, used by the care page (SitPage)
--    to render the staged packet for a booking's participants and by
--    the family dashboard to name a booking's caregiver. Everything
--    else cross-member moves to the staged views (below).
-- B. `members_connected` narrowed to the agreed connection tier: street
--    address, home packet fields, email, phone and emergency-contact
--    fields are removed. (The view never carried home_notes; the packet
--    stays booking-only via SitPage + the base-table clause above.)
--    `is_test` is added so the village/search surfaces that reroute to
--    this view keep their test-account filter.
-- C. `members_preview` extended (append-only) with the profile-tier
--    fields the name/avatar lookups for non-connections need:
--    avatar_url (photo is preview-tier by design), last_initial
--    (computed — full last names stay connection-tier), is_test and
--    privacy_show_location (flags, not data).
-- D. notifications INSERT: the public WITH CHECK (true) policy is
--    dropped. Inserts now require an authenticated caller sending as
--    themselves (from_user_id = auth.uid()). Every client insert path
--    already sends as the caller (verified in code, Build #27); the
--    notification-writing RPCs (claim_event_invites, fulfill_care_need,
--    share_care_with) are SECURITY DEFINER and unaffected; the email
--    function uses the service role and is unaffected.

-- ── A. members SELECT policies ──────────────────────────────────────

drop policy if exists "members_select_for_matching" on public.members;

create or replace function public.is_sit_counterpart(p_member_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.sits s
    where (s.family_member_id = p_member_id or s.caregiver_member_id = p_member_id)
      and (auth.uid() = s.family_member_id
        or auth.uid() = s.caregiver_member_id
        or auth.uid() = s.co_parent_member_id)
  );
$$;

create policy "members_select_sit_counterparts" on public.members
  for select to authenticated
  using (public.is_sit_counterpart(id));

-- ── B. members_connected narrowed ───────────────────────────────────
-- No view depends on members_connected (verified: only posts_with_author
-- depends on a members view, and it hangs off members_preview), so a
-- drop + recreate is safe. Grants and security_invoker=off are
-- re-asserted to match the live state being replaced.

drop view if exists public.members_connected;

create view public.members_connected
with (security_invoker = off) as
select
  id,
  first_name,
  last_name,
  zip_code,
  role,
  num_kids,
  kids_ages,
  care_types,
  schedule_preferences,
  bio,
  profile_complete,
  waitlist_entry_id,
  created_at,
  updated_at,
  also_open_to,
  situation,
  timeline,
  neighborhood,
  schedule_flexible,
  caregiver_work_types,
  ready_to_start,
  user_intent,
  vetting_required,
  vetting_status,
  vetting_types,
  vetting_fee_acknowledged,
  metadata,
  other_needs,
  schedule,
  onboarding_complete,
  availability_days,
  availability_blocks,
  special_availability,
  children_age_groups,
  budget_tiers,
  transportation_required,
  language_requirement,
  require_identity_verified,
  require_background_verified,
  languages,
  availability_detail,
  roles,
  avatar_url,
  comfortable_with_pets,
  smoke_free_required,
  willing_to_travel,
  available_overnight,
  privacy_show_full_name,
  privacy_show_location,
  privacy_show_phone,
  privacy_appear_in_search,
  phone_verified,
  instagram_handle,
  linkedin_url,
  facebook_url,
  care_need_options,
  care_offer_options,
  care_specific_needs,
  current_care_setup,
  hosting_interest,
  target_budget_range,
  target_budget,
  budget_tier,
  support_offered,
  support_needed,
  support_notes,
  weekly_schedule,
  available_to_help_schedule,
  notification_prefs,
  matching_prefs,
  village_prefs,
  schedule_notes,
  timezone,
  is_test
from public.members m
where (
  id = auth.uid()
  or exists (
    select 1
    from public.connections c
    where c.status = 'accepted'
      and ((c.requester_id = auth.uid() and c.recipient_id = m.id)
        or (c.requester_id = m.id and c.recipient_id = auth.uid()))
  )
);

grant select on public.members_connected to anon, authenticated, service_role;

-- ── C. members_preview extended (append-only) ───────────────────────

create or replace view public.members_preview as
select
  id,
  first_name,
  role,
  neighborhood,
  zip_code,
  bio,
  num_kids,
  children_age_groups,
  care_types,
  availability_days,
  availability_blocks,
  schedule_flexible,
  languages,
  situation,
  timeline,
  also_open_to,
  budget_tiers,
  avatar_url,
  left(last_name, 1) as last_initial,
  is_test,
  privacy_show_location
from public.members;

alter view public.members_preview set (security_invoker = off);

-- ── D. notifications INSERT policy ──────────────────────────────────

drop policy if exists "Anyone can create notifications" on public.notifications;
drop policy if exists "Authenticated users can create notifications" on public.notifications;

create policy "Authenticated users can create notifications" on public.notifications
  for insert to authenticated
  with check (from_user_id = auth.uid());
