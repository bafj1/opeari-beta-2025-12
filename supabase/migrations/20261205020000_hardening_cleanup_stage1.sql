-- ============================================================
-- 20261205020000_hardening_cleanup_stage1.sql
-- Hardening cleanup, stage 1 (approved by Breada 2026-12-05).
--
-- Part 1: routine EXECUTE tightening. Of 59 public-schema routines
--   callable by anon/PUBLIC, only 4 have a genuine signed-out use
--   case and keep anon EXECUTE: claim_event_invites,
--   get_event_invite_preview, get_waitlist_count,
--   resolve_referral_code. authenticated and service_role keep
--   their existing explicit grants everywhere below.
-- Part 2: table DELETE grants. The client deletes rows itself on
--   exactly 11 tables (call sites in src); authenticated keeps
--   DELETE on those and loses it everywhere else. anon loses
--   DELETE on every table and view that held it.
-- Part 3: dormant service_type columns (default 'childcare') on
--   caregiver_profiles, care_needs, sits. Additive only: no code
--   reads or writes the column; it makes the future pet-care
--   pilot a flip instead of a live-data migration.
--
-- Rehearsed on staging (kuqiukfyenuyxkwnttcb) 2026-12-05 with a
-- role-simulated smoke suite before any production application.
-- ============================================================

-- Part 1a: member-facing and internal routines -- revoke EXECUTE
-- from PUBLIC and anon. (Helpers used by RLS policies, views and
-- member RPCs keep authenticated EXECUTE; every internal caller
-- of these helpers is a SECURITY DEFINER function or a trigger.)
revoke execute on function public.children_ages_only(p_display text) from public, anon;
revoke execute on function public.clear_care_request_notifications(p_need_id uuid, p_recipient_id uuid) from public, anon;
revoke execute on function public.community_need_preview(p_need_id uuid) from public, anon;
revoke execute on function public.community_need_previews() from public, anon;
revoke execute on function public.community_radius_miles() from public, anon;
revoke execute on function public.community_radius_miles_for(p_kind text) from public, anon;
revoke execute on function public.connection_tier(p_me uuid, p_other uuid) from public, anon;
revoke execute on function public.ensure_connection_for_care_send(p_need_id uuid, p_recipient_id uuid) from public, anon;
revoke execute on function public.generate_referral_code(p_first_name text, p_seed uuid, p_salt integer) from public, anon;
revoke execute on function public.get_community_intel(query_user_id uuid) from public, anon;
revoke execute on function public.get_connected_member_profile(member_id uuid) from public, anon;
revoke execute on function public.get_connection_count(user_id uuid) from public, anon;
revoke execute on function public.get_connection_status(user_a uuid, user_b uuid) from public, anon;
revoke execute on function public.get_discoverable_members() from public, anon;
revoke execute on function public.get_incoming_interests() from public, anon;
revoke execute on function public.get_my_referrals() from public, anon;
revoke execute on function public.get_referred_caregivers(p_user_id uuid, p_limit integer) from public, anon;
revoke execute on function public.get_referred_caretakers(p_viewer_id uuid, p_limit integer) from public, anon;
revoke execute on function public.get_suggested_connections(p_user_id uuid, p_limit integer) from public, anon;
revoke execute on function public.increment_referral_count(ref_code text) from public, anon;
revoke execute on function public.interest_context_for_parent(p_need_ids uuid[]) from public, anon;
revoke execute on function public.is_approved_caregiver(p_member_id uuid) from public, anon;
revoke execute on function public.is_household_member(p_household_id uuid) from public, anon;
revoke execute on function public.is_sit_counterpart(p_member_id uuid) from public, anon;
revoke execute on function public.member_zip(p_member_id uuid) from public, anon;
revoke execute on function public.mutual_connection(p_me uuid, p_other uuid) from public, anon;
revoke execute on function public.record_care_need_view(p_need_id uuid) from public, anon;
revoke execute on function public.repost_care_need(p_need_id uuid) from public, anon;
revoke execute on function public.resolve_referral_link(p_token text) from public, anon;
revoke execute on function public.respond_to_rate_proposal(p_proposal_id uuid, p_confirm boolean) from public, anon;
revoke execute on function public.set_interest_status(p_interest_id uuid, p_status text) from public, anon;
revoke execute on function public.sit_window_active(s sits) from public, anon;
revoke execute on function public.update_incoming_interest_status(p_interest_id uuid, p_new_status text) from public, anon;
revoke execute on function public.wave2_member_label(p_member_id uuid) from public, anon;
revoke execute on function public.zip_distance_miles(p_zip_a text, p_zip_b text) from public, anon;

-- Part 1b: trigger-only and dead routines -- revoke EXECUTE from
-- all client roles. Trigger invocation does not check EXECUTE,
-- so every trigger below keeps firing; this only removes the
-- direct-call surface (e.g. the fire_* email hooks).
revoke execute on function public.endorsements_guard_recipient_update() from public, anon, authenticated;
revoke execute on function public.fire_cancellation_email() from public, anon, authenticated;
revoke execute on function public.fire_endorsement_email() from public, anon, authenticated;
revoke execute on function public.fire_summary_email() from public, anon, authenticated;
revoke execute on function public.fire_urgent_email() from public, anon, authenticated;
revoke execute on function public.guard_care_need_share_columns() from public, anon, authenticated;
revoke execute on function public.link_endorsements_on_signup() from public, anon, authenticated;
revoke execute on function public.members_deletion_gate() from public, anon, authenticated;
revoke execute on function public.members_fill_referral_code() from public, anon, authenticated;
revoke execute on function public.notify_co_parent_access_change() from public, anon, authenticated;
revoke execute on function public.password_reset_requests_flag_temp() from public, anon, authenticated;
revoke execute on function public.password_reset_requests_sanitize() from public, anon, authenticated;
revoke execute on function public.pending_referrals_attach() from public, anon, authenticated;
revoke execute on function public.set_updated_at() from public, anon, authenticated;
revoke execute on function public.sits_guard_protected_columns() from public, anon, authenticated;
revoke execute on function public.sits_need_sync() from public, anon, authenticated;
revoke execute on function public.sits_reliability_followup() from public, anon, authenticated;
revoke execute on function public.sits_schedule_guard() from public, anon, authenticated;
revoke execute on function public.update_updated_at_column() from public, anon, authenticated;
revoke execute on function public.waitlist_count_referral_on_approval() from public, anon, authenticated;

-- Part 2a: anon loses DELETE on every table/view that held it.
revoke delete on table public.care_need_rate_proposals from anon;
revoke delete on table public.care_need_view_stats from anon;
revoke delete on table public.care_needs from anon;
revoke delete on table public.caregiver_profiles from anon;
revoke delete on table public.caregiver_referrals from anon;
revoke delete on table public.comment_likes from anon;
revoke delete on table public.connections from anon;
revoke delete on table public.content_reports from anon;
revoke delete on table public.conversations from anon;
revoke delete on table public.endorsements from anon;
revoke delete on table public.event_invites from anon;
revoke delete on table public.household_invites from anon;
revoke delete on table public.household_members from anon;
revoke delete on table public.households from anon;
revoke delete on table public.interest_requests from anon;
revoke delete on table public.invites from anon;
revoke delete on table public.kids from anon;
revoke delete on table public.member_kids_display from anon;
revoke delete on table public.member_schedule from anon;
revoke delete on table public.members from anon;
revoke delete on table public.members_connected from anon;
revoke delete on table public.members_preview from anon;
revoke delete on table public.messages from anon;
revoke delete on table public.notifications from anon;
revoke delete on table public.post_comments from anon;
revoke delete on table public.post_likes from anon;
revoke delete on table public.post_reports from anon;
revoke delete on table public.posts from anon;
revoke delete on table public.posts_with_author from anon;
revoke delete on table public.project_fingerprint from anon;
revoke delete on table public.public_profiles from anon;
revoke delete on table public.saved_matches from anon;
revoke delete on table public.sit_reactions from anon;
revoke delete on table public.sit_summary_share_stats from anon;
revoke delete on table public.sit_updates from anon;
revoke delete on table public.sits from anon;
revoke delete on table public.storage_purge_queue from anon;
revoke delete on table public.summary_guest_reactions from anon;
revoke delete on table public.update_reactions from anon;
revoke delete on table public.user_preferences from anon;
revoke delete on table public.waitlist from anon;
revoke delete on table public.zip_centroids from anon;

-- Part 2b: authenticated loses DELETE where the app never deletes
-- client-side. Kept on: care_needs, caregiver_certification_documents, comment_likes, interest_requests, kids, messages, notifications, post_likes, sit_reactions, summary_guest_reactions, update_reactions.
revoke delete on table public.care_need_rate_proposals from authenticated;
revoke delete on table public.care_need_view_stats from authenticated;
revoke delete on table public.caregiver_profiles from authenticated;
revoke delete on table public.caregiver_referrals from authenticated;
revoke delete on table public.connections from authenticated;
revoke delete on table public.content_reports from authenticated;
revoke delete on table public.conversations from authenticated;
revoke delete on table public.endorsements from authenticated;
revoke delete on table public.event_invites from authenticated;
revoke delete on table public.household_invites from authenticated;
revoke delete on table public.household_members from authenticated;
revoke delete on table public.households from authenticated;
revoke delete on table public.invites from authenticated;
revoke delete on table public.member_kids_display from authenticated;
revoke delete on table public.member_schedule from authenticated;
revoke delete on table public.members from authenticated;
revoke delete on table public.members_connected from authenticated;
revoke delete on table public.members_preview from authenticated;
revoke delete on table public.post_comments from authenticated;
revoke delete on table public.post_reports from authenticated;
revoke delete on table public.posts from authenticated;
revoke delete on table public.posts_with_author from authenticated;
revoke delete on table public.project_fingerprint from authenticated;
revoke delete on table public.public_profiles from authenticated;
revoke delete on table public.saved_matches from authenticated;
revoke delete on table public.sit_summary_share_stats from authenticated;
revoke delete on table public.sit_updates from authenticated;
revoke delete on table public.sits from authenticated;
revoke delete on table public.storage_purge_queue from authenticated;
revoke delete on table public.user_preferences from authenticated;
revoke delete on table public.waitlist from authenticated;
revoke delete on table public.zip_centroids from authenticated;

-- Part 3: dormant service_type (additive, default 'childcare').
alter table public.caregiver_profiles add column if not exists service_type text default 'childcare';
alter table public.care_needs add column if not exists service_type text default 'childcare';
alter table public.sits add column if not exists service_type text default 'childcare';
