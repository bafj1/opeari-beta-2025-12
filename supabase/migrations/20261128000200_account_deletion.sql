-- ============================================================================
-- Opeari v1 rebuild — REAL ACCOUNT DELETION (30-day grace, then purge)
-- ============================================================================
-- Directed by Breada 2026-11-28: follow standard practice — a deletion
-- request schedules removal 30 days out, signing back in during the grace
-- period cancels it, and after the grace period the person's own data is
-- permanently removed while shared sit records stay in the other party's
-- history with the departing name shown as "Former member".
--
-- Contents (additive, plus three FK delete-rule changes that exist solely
-- so shared sit rows can survive a member leaving):
--   1. members.deletion_requested_at + members.purge_after
--   2. sits.family_display_name + sits.caregiver_display_name (snapshots the
--      purge fills with 'Former member'), and the three sits FKs become
--      nullable ON DELETE SET NULL so a sit outlives a departed participant
--      and a deleted care need.
--   3. public.purge_deleted_accounts() — the purge itself. SECURITY DEFINER,
--      execute revoked from app roles; run by an admin / service role only.
--   4. public.storage_purge_queue — Supabase forbids deleting storage
--      objects from SQL (protect_delete trigger: "Use the Storage API
--      instead"), so the purge QUEUES the departing member's objects here
--      and a documented admin step deletes them through the Storage API.
--      The departed login is gone immediately, so queued objects are
--      reachable only by the surviving sit participant until that step runs.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Deletion scheduling columns on members
-- ----------------------------------------------------------------------------

ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS deletion_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS purge_after timestamptz;

COMMENT ON COLUMN public.members.deletion_requested_at IS 'When the member asked to delete their account (starts the 30-day grace period)';
COMMENT ON COLUMN public.members.purge_after IS 'When the account becomes eligible for permanent purge; signing in before this cancels the deletion';

-- ----------------------------------------------------------------------------
-- 2. Sits survive a departed participant
-- ----------------------------------------------------------------------------

ALTER TABLE public.sits
  ADD COLUMN IF NOT EXISTS family_display_name text,
  ADD COLUMN IF NOT EXISTS caregiver_display_name text;

COMMENT ON COLUMN public.sits.family_display_name IS 'Set to ''Former member'' by the purge when the family account is deleted; the sit row itself stays for the caregiver''s history';
COMMENT ON COLUMN public.sits.caregiver_display_name IS 'Set to ''Former member'' by the purge when the caregiver account is deleted; the sit row itself stays for the family''s history';

ALTER TABLE public.sits ALTER COLUMN family_member_id DROP NOT NULL;
ALTER TABLE public.sits ALTER COLUMN caregiver_member_id DROP NOT NULL;
ALTER TABLE public.sits ALTER COLUMN care_need_id DROP NOT NULL;

ALTER TABLE public.sits DROP CONSTRAINT sits_family_member_id_fkey;
ALTER TABLE public.sits ADD CONSTRAINT sits_family_member_id_fkey
  FOREIGN KEY (family_member_id) REFERENCES public.members(id) ON DELETE SET NULL;

ALTER TABLE public.sits DROP CONSTRAINT sits_caregiver_member_id_fkey;
ALTER TABLE public.sits ADD CONSTRAINT sits_caregiver_member_id_fkey
  FOREIGN KEY (caregiver_member_id) REFERENCES public.members(id) ON DELETE SET NULL;

ALTER TABLE public.sits DROP CONSTRAINT sits_care_need_id_fkey;
ALTER TABLE public.sits ADD CONSTRAINT sits_care_need_id_fkey
  FOREIGN KEY (care_need_id) REFERENCES public.care_needs(id) ON DELETE SET NULL;

-- ----------------------------------------------------------------------------
-- 3. Storage purge queue (objects themselves are deleted via the Storage
--    API by an admin step that then stamps done_at)
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.storage_purge_queue (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  bucket_id text NOT NULL,
  object_name text NOT NULL,
  member_id uuid,
  requested_at timestamp with time zone DEFAULT now() NOT NULL,
  done_at timestamp with time zone
);

ALTER TABLE public.storage_purge_queue ENABLE ROW LEVEL SECURITY;
-- No app policies: only the purge function (definer) writes here, and only
-- admins / the service role read it.

-- ----------------------------------------------------------------------------
-- 4. The purge
-- ----------------------------------------------------------------------------
-- For every account past its purge_after date:
--   * shared sits are anonymized on the departing side ('Former member')
--     and kept for the other party;
--   * the member's own rows are deleted: kids, messages they sent,
--     notifications, connections, care needs, endorsements, invites,
--     posts, schedule, referrals, saved matches, preferences, public
--     profile, caregiver profile, and the sit updates they authored;
--   * storage objects they uploaded (sit-photos + avatars) are queued in
--     storage_purge_queue for deletion through the Storage API;
--   * the members row and finally the auth.users login are deleted.
-- Conversations the member took part in are removed for both sides: the
-- schema cascades conversations from their participants, and a private
-- thread has no remaining owner once one side is gone.
-- Returns the number of accounts purged.

CREATE OR REPLACE FUNCTION public.purge_deleted_accounts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, storage
AS $function$
DECLARE
  target record;
  purged integer := 0;
BEGIN
  FOR target IN
    SELECT id FROM public.members
    WHERE deletion_requested_at IS NOT NULL
      AND purge_after IS NOT NULL
      AND purge_after <= now()
  LOOP
    -- Anonymize shared sits on the departing side (rows survive via SET NULL)
    UPDATE public.sits SET family_display_name = 'Former member'
      WHERE family_member_id = target.id;
    UPDATE public.sits SET caregiver_display_name = 'Former member'
      WHERE caregiver_member_id = target.id;

    -- Storage: SQL deletion from storage.objects is blocked by Supabase
    -- (protect_delete), so queue the objects they uploaded for removal
    -- through the Storage API (see storage_purge_queue).
    INSERT INTO public.storage_purge_queue (bucket_id, object_name, member_id)
    SELECT bucket_id, name, target.id FROM storage.objects
    WHERE (bucket_id = 'sit-photos' AND owner = target.id)
       OR (bucket_id = 'avatars'
           AND (owner = target.id OR name LIKE target.id::text || '/%'));

    -- Their own content and records (explicit where FKs do not cascade)
    DELETE FROM public.sit_updates WHERE author_member_id = target.id;
    DELETE FROM public.messages WHERE sender_id = target.id;
    DELETE FROM public.notifications WHERE user_id = target.id;
    DELETE FROM public.kids WHERE user_id = target.id;
    DELETE FROM public.care_needs WHERE member_id = target.id;
    DELETE FROM public.connections
      WHERE requester_id = target.id OR recipient_id = target.id;
    DELETE FROM public.interest_requests WHERE caregiver_id = target.id;
    DELETE FROM public.endorsements
      WHERE author_id = target.id OR endorser_id = target.id OR recipient_id = target.id;
    DELETE FROM public.invites WHERE inviter_id = target.id;
    DELETE FROM public.member_schedule WHERE member_id = target.id;
    DELETE FROM public.caregiver_referrals
      WHERE caregiver_id = target.id OR referrer_id = target.id;
    DELETE FROM public.saved_matches
      WHERE saver_id = target.id OR saved_member_id = target.id;
    DELETE FROM public.user_preferences WHERE user_id = target.id;
    DELETE FROM public.public_profiles WHERE user_id = target.id;
    DELETE FROM public.comment_likes WHERE user_id = target.id;
    DELETE FROM public.post_likes WHERE user_id = target.id;
    DELETE FROM public.post_comments WHERE author_id = target.id;
    DELETE FROM public.post_reports WHERE reporter_id = target.id;
    UPDATE public.content_reports SET reviewed_by = NULL WHERE reviewed_by = target.id;
    DELETE FROM public.posts WHERE author_id = target.id;
    DELETE FROM public.caregiver_profiles WHERE user_id = target.id;

    -- The member row (remaining child rows cascade; sits keep their
    -- anonymized snapshot and lose only the departed side's FK)
    DELETE FROM public.members WHERE id = target.id;

    -- The login itself
    DELETE FROM auth.users WHERE id = target.id;

    purged := purged + 1;
  END LOOP;
  RETURN purged;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.purge_deleted_accounts() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.purge_deleted_accounts() FROM anon;
REVOKE EXECUTE ON FUNCTION public.purge_deleted_accounts() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.purge_deleted_accounts() TO service_role;
