-- 20261201000400_batch2.sql
-- Batch 2 of the "work through all 40" program (delta audit, Areas 2
-- and 5): paperwork / reproducibility captures. Everything in this
-- file documents or reproduces state that ALREADY EXISTS LIVE; it is
-- not a behavior change. Sources: the 2026-11-29 back-end audit
-- (fix list A.2–A.5) and read-only live reads on 2026-12-01
-- (storage.buckets, pg_policies, pg_indexes,
-- information_schema.role_table_grants against ycrxnejxvdghseygrnve).
--
-- Ship manifest position: SIXTH of the Dec-1 package, after
-- 20261130000300_chunk2, 20261201000000_wave1_fix_first,
-- 20261201000100_wave2_cancel_urgent_contacts,
-- 20261201000200_password_reset_requests, 20261201000300_batch1.
-- (The households capture, 20261129000300_households.sql, rides in
-- its original chain position between build22 and build25, ahead of
-- this whole package.)
--
-- Environment targeting, per section:
--   §1 avatars bucket + policies — production: no-op (bucket insert
--      is ON CONFLICT DO NOTHING; policies are dropped-if-exists and
--      recreated byte-identical to live). Staging rebuild: creates
--      them, so profile-photo upload works from scratch.
--   §2 table grants capture — production: no-op (every grant listed
--      is already held live; re-granting a held privilege changes
--      nothing). Staging rebuild: reproduces the live grant state
--      explicitly instead of relying on default-privilege assumptions
--      (the delta audit's staging-rehearsal item 6).
--   §3 missing indexes — production: CREATE INDEX IF NOT EXISTS; all
--      eight are genuinely absent live except kids_household_idx,
--      which exists live and no-ops. Staging rebuild: creates all.
--   §4 duplicate-policy consolidation — production and staging
--      alike: drops exactly six policies, each provably redundant
--      (an identical twin survives). DROP POLICY IF EXISTS keeps a
--      re-run a no-op.

-- =====================================================================
-- §1  Avatars storage bucket + its three policies (audit A.2)
-- =====================================================================
-- Live state read 2026-12-01: bucket avatars, public = true,
-- file_size_limit NULL, allowed_mime_types NULL; 12 objects live.
-- The client uploads to {auth_user_id}/{timestamp}.jpg with
-- upsert: true (Settings/ProfilePanel.tsx), which is why the bucket
-- needs INSERT and UPDATE policies, and reads via getPublicUrl,
-- which is why the bucket is public. Policy names and expressions
-- below are byte-identical to pg_policies live:
--   "Public avatar access"      SELECT, roles {public},
--                               USING (bucket_id = 'avatars')
--   "Users can upload own avatar" INSERT, roles {public},
--                               WITH CHECK (bucket + first folder =
--                               caller's auth uid)
--   "Users can update own avatar" UPDATE, roles {public},
--                               USING (same folder expression);
--                               live carries no WITH CHECK, so the
--                               check defaults to the USING clause —
--                               reproduced that way here.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('avatars', 'avatars', true, NULL, NULL)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Public avatar access" ON storage.objects;
CREATE POLICY "Public avatar access"
    ON storage.objects FOR SELECT TO public
    USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Users can upload own avatar" ON storage.objects;
CREATE POLICY "Users can upload own avatar"
    ON storage.objects FOR INSERT TO public
    WITH CHECK (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = (auth.uid())::text
    );

DROP POLICY IF EXISTS "Users can update own avatar" ON storage.objects;
CREATE POLICY "Users can update own avatar"
    ON storage.objects FOR UPDATE TO public
    USING (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = (auth.uid())::text
    );

-- =====================================================================
-- §2  Table-level grants capture (audit A.4)
-- =====================================================================
-- Live state read 2026-12-01 from
-- information_schema.role_table_grants: EVERY app table and view in
-- the public schema grants the full privilege set (SELECT, INSERT,
-- UPDATE, DELETE, REFERENCES, TRIGGER, TRUNCATE) to anon,
-- authenticated, and service_role — the Supabase default-privileges
-- signature. No migration in the chain records any of it (the
-- baseline header says so explicitly). The GRANT below enumerates
-- exactly the objects this chain creates (baseline through batch1,
-- plus the households file at 20261129000300) that carry that live
-- state, so a from-scratch rebuild reproduces it whether or not the
-- target project's default privileges match production's.
--
-- Deliberate EXCLUSIONS — do not "fix" these by adding them here:
--   * public.private_config — created by build41, which revokes all
--     app-role access in its own file; live grants are service_role
--     (+ owner) only. Self-contained; untouched here.
--   * public.password_reset_requests — its own migration
--     (20261201000200) revokes SELECT/UPDATE/DELETE from anon and
--     authenticated and grants INSERT only. A blanket GRANT ALL in
--     this later file would silently undo the reset flow's
--     no-enumeration design.
--   * public.sit_summary_share_stats — exists live but is created by
--     the build-53 branch (PR #42), not by this chain; granting it
--     here would fail a from-scratch rebuild of this chain. Its
--     grants ride with that branch's migration when it merges.
--
-- Function EXECUTE grants are NOT captured here: unlike table
-- grants, they are already handled per-function inside the chain
-- (33 explicit GRANT EXECUTE statements plus targeted REVOKEs, e.g.
-- purge_deleted_accounts and share_care_with lose PUBLIC/anon
-- execute in account_deletion / build21 / build25). The live
-- default pattern (EXECUTE to PUBLIC + the three app roles) was
-- verified against pg_proc ACLs on 2026-12-01; the only live
-- function ACL with no chain file behind it is
-- record_summary_share_view (build-53 branch, same story as its
-- table above).

GRANT ALL ON TABLE
    public.care_need_rate_proposals, public.care_need_view_stats,
    public.care_needs, public.caregiver_profiles,
    public.caregiver_referrals, public.comment_likes,
    public.connections, public.content_reports,
    public.conversations, public.endorsements, public.event_invites,
    public.household_invites, public.household_members,
    public.households, public.interest_requests, public.invites,
    public.kids, public.match_people, public.member_kids_display,
    public.member_schedule, public.members, public.members_connected,
    public.members_preview, public.messages, public.notifications,
    public.post_comments, public.post_likes, public.post_reports,
    public.posts, public.posts_with_author, public.project_fingerprint,
    public.public_profiles, public.public_profiles_v0,
    public.saved_matches, public.sit_reactions, public.sit_updates,
    public.sits, public.storage_purge_queue, public.update_reactions,
    public.user_preferences, public.waitlist, public.zip_centroids
TO anon, authenticated, service_role;

-- =====================================================================
-- §3  Missing indexes (back-end audit §2, items 1–6 + one capture)
-- =====================================================================
-- Items 1–3 are the audit's named three; 4–6 are its remaining
-- "missing indexes that will bite". All verified absent live via
-- pg_indexes on 2026-12-01 (and absent from every chain file).

-- 1. kids.user_id — every care-need form / job view / settings visit
--    loads children by owner; kids had only pkey + kids_household_idx.
CREATE INDEX IF NOT EXISTS kids_user_id_idx
    ON public.kids (user_id);

-- 2. conversations.participant_2 — the header unread check runs
--    .or(participant_1, participant_2) on every page load; only the
--    (participant_1, participant_2) unique pair existed.
CREATE INDEX IF NOT EXISTS conversations_participant_2_idx
    ON public.conversations (participant_2);

-- 3. sits.co_parent_member_id — family/caregiver had single-column
--    indexes; the co-parent .or() leg seq-scanned.
CREATE INDEX IF NOT EXISTS sits_co_parent_member_id_idx
    ON public.sits (co_parent_member_id);

-- 4. sits date/status — calendar and upcoming queries filter
--    sit_date per member; the composites serve member + date order.
CREATE INDEX IF NOT EXISTS sits_family_member_date_idx
    ON public.sits (family_member_id, sit_date);
CREATE INDEX IF NOT EXISTS sits_caregiver_member_date_idx
    ON public.sits (caregiver_member_id, sit_date);

-- 5. post_comments.post_id — parked village-board table; the audit
--    marks this moot while /posts stays retired. Included so the
--    capture is complete if the board is ever unparked; one index
--    on an empty parked table costs nothing.
CREATE INDEX IF NOT EXISTS idx_post_comments_post
    ON public.post_comments (post_id);

-- 6. notifications (user_id, created_at DESC) — the composite the
--    bell/page actually sorts by; only (user_id), (user_id, read)
--    partial, and (created_at DESC) existed separately.
CREATE INDEX IF NOT EXISTS idx_notifications_user_created
    ON public.notifications (user_id, created_at DESC);

-- Capture (not an audit item): kids_household_idx exists LIVE
-- (pg_indexes, 2026-12-01) but no chain file creates it — the PR #39
-- households reconstruction omits it. Recorded here rather than by
-- altering that file's semantics. IF NOT EXISTS makes production a
-- no-op; a rebuild gains the index live already has.
CREATE INDEX IF NOT EXISTS kids_household_idx
    ON public.kids (household_id);

-- =====================================================================
-- §4  Duplicate-policy consolidation (back-end audit §3.4)
-- =====================================================================
-- Rule applied, strictly: a policy is dropped ONLY when a surviving
-- policy has the same command, the same roles, and an identical
-- expression, so the permissive union is provably unchanged. Every
-- pair below was verified twice: in the baseline source text and in
-- live pg_policies on 2026-12-01. Before/after counts for the three
-- touched tables: notifications 7 -> 5, interest_requests 8 -> 5,
-- care_needs 10 -> 9 (chain state, i.e. after wave1's drop of
-- care_requests_read_visible_open).

-- notifications: two identical owner SELECT policies (public,
-- user_id = auth.uid()). Keep "Users can view own notifications".
DROP POLICY IF EXISTS "Users read own notifications" ON public.notifications;

-- notifications: two identical owner UPDATE policies (public,
-- user_id = auth.uid(), no WITH CHECK on either, so the check
-- defaults to the USING expression on both). Keep
-- "Users can update own notifications".
DROP POLICY IF EXISTS "Users update own notifications" ON public.notifications;

-- interest_requests: two identical caregiver FOR ALL policies
-- (authenticated, auth.uid() = caregiver_id, same WITH CHECK).
-- Keep "Caregiver manages own interest".
DROP POLICY IF EXISTS "interest_requests_caregiver_all" ON public.interest_requests;

-- interest_requests: two identical family SELECT policies
-- (authenticated, same EXISTS over care_needs.member_id).
-- Keep "Family views interests for own request".
DROP POLICY IF EXISTS "interest_requests_family_select" ON public.interest_requests;

-- interest_requests: two identical family UPDATE policies
-- (authenticated, same EXISTS, same WITH CHECK).
-- Keep "Family updates interests for own request".
DROP POLICY IF EXISTS "interest_requests_family_update" ON public.interest_requests;

-- care_needs: two identical owner FOR ALL policies (authenticated,
-- auth.uid() = member_id, same WITH CHECK). Keep
-- "Families manage own requests".
DROP POLICY IF EXISTS "care_requests_owner_all" ON public.care_needs;

-- LEFT ALONE (overlap that is NOT provably identical under the rule
-- above — recorded so a future pass does not re-litigate them):
--   * connections INSERT pair — "Users can create connections"
--     (authenticated) vs "Users can send connection requests"
--     (public): same WITH CHECK (auth.uid() = requester_id) but
--     DIFFERENT roles. In practice the public policy's check fails
--     closed for anon (auth.uid() is NULL), so the pair's effect is
--     close to the public policy alone — but "close" is not the
--     standard this section applies. Left for a deliberate
--     role-normalization decision, not a paperwork pass.
--   * care_needs per-command owner policies (INSERT/SELECT/UPDATE/
--     DELETE, roles {public}) vs the surviving FOR ALL policy
--     (roles {authenticated}): they overlap for authenticated
--     owners, but roles and command granularity differ. Same
--     reasoning as above.
--   * endorsements — the baseline's duplicate INSERT/SELECT/UPDATE
--     pairs were already replaced inside this chain (wave1's
--     guarded insert/update; batch1's select pair), so nothing
--     remains to consolidate here.
--   * notifications INSERT — already consolidated by build27 and
--     build29 (single authenticated policy with the from_user_id
--     check). Nothing to do.
