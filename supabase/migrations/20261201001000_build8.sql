-- ============================================================================
-- Build #8 (2026-12-01): SUMMARY RECIPIENT PASS — guest reactions.
--
-- The shared summary is the growth artifact: a parent sends the link
-- to a friend, and until now the friend could do exactly nothing
-- with it — no way to answer, so zero reactions was the designed
-- outcome (round 3, Lens 2). This migration is the data half of the
-- fix: a guest holding the share link can send some love and/or one
-- short note back, WITHOUT an account, and both the sender (the
-- family member who shared) and the sitter see it on their own view
-- of the completed care page.
--
-- New table public.summary_guest_reactions — deliberately NOT an
-- extension of sit_reactions (build #44): that table's author is a
-- member (from_member_id FK, RLS keyed on auth.uid()), and a guest
-- is not a member. The guest's credential is the share token
-- itself, so the row stores only a SHA-256 HASH of the token —
-- never the token — which is enough to enforce the semantics:
--
--   * one 'love' per token per booking (partial unique index);
--   * one 'note' per token per booking (partial unique index) —
--     send-once, like the member note in build #44;
--   * a note is capped at 300 characters (the function trims and
--     caps before insert; the CHECK is the backstop).
--
-- So one shared link can produce at most two guest-reaction rows,
-- ever. That is the abuse ceiling the design can honestly claim:
-- there is nothing to flood. If a parent revokes sharing and later
-- creates a fresh link, the fresh token is a fresh credential and
-- may react again — the old rows stay attached to the booking,
-- attributed simply as "a guest."
--
-- Access (RLS):
--   SELECT — the booking's participants only (family member,
--     co-parent, caregiver), mirroring sit_reactions. Guests never
--     read the table: the react function (service role) reports a
--     token's own state back to the share page directly.
--   INSERT — NO policy and NO grant for anon/authenticated. The
--     only writer is netlify/functions/shared-summary-react.js,
--     which validates the token against sits.summary_share_token
--     (and its 90-day expiry) with the service role before
--     inserting, and writes the sender + sitter notifications in
--     the same pass — so a reaction can never exist without its
--     notifications, and an "already reacted" retry never
--     double-notifies.
--   DELETE — the booking's family member only: the sender can
--     remove a guest reaction from their own summary (moderation
--     of anonymous free text is the sender's call). Co-parents and
--     the caregiver cannot delete guest reactions.
--
-- The purge story: account deletion (batch 1's purge) already
-- cascades through sits; sit_id's ON DELETE CASCADE carries guest
-- reactions with the booking, and token_hash is a hash of a dead
-- token — nothing identifiable survives.
--
-- Ship manifest position: TWELFTH of the Dec-1 package, after
--   1. 20261130000300_chunk2.sql
--   2. 20261201000000_wave1_fix_first.sql
--   3. 20261201000100_wave2_cancel_urgent_contacts.sql
--   4. 20261201000200_password_reset_requests.sql
--   5. 20261201000300_batch1.sql
--   6. 20261201000400_batch2.sql
--   7. 20261201000500_batch3.sql
--   8. 20261201000600_build1.sql
--   9. 20261201000700_build3.sql
--  10. 20261201000800_build5.sql
--  11. 20261201000900_build6.sql
--  12. 20261201001000_build8.sql  (this file)
--
-- Fix pass (2026-12-01): table/index/policy creation is now
-- idempotent (IF NOT EXISTS / DROP POLICY IF EXISTS) so a
-- rehearsal re-run cannot strand the chain half-applied. No
-- effect change on a fresh database.
-- Out-of-band config: NONE. The react function reuses the service
-- role key + SUPABASE_URL the shared-summary function already
-- needs; no new private_config keys, no new Netlify env vars.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.summary_guest_reactions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  sit_id uuid NOT NULL,
  token_hash text NOT NULL,
  kind text NOT NULL,
  note text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT summary_guest_reactions_pkey PRIMARY KEY (id),
  CONSTRAINT summary_guest_reactions_sit_id_fkey FOREIGN KEY (sit_id) REFERENCES public.sits(id) ON DELETE CASCADE,
  CONSTRAINT summary_guest_reactions_kind_check CHECK ((kind = ANY (ARRAY['love'::text, 'note'::text]))),
  CONSTRAINT summary_guest_reactions_note_check CHECK (
    (kind = 'love'::text AND note IS NULL)
    OR (kind = 'note'::text AND note IS NOT NULL AND length(btrim(note)) > 0 AND length(note) <= 300)
  ),
  CONSTRAINT summary_guest_reactions_token_hash_check CHECK ((token_hash ~ '^[0-9a-f]{64}$'))
);

-- One heart per shared link per booking.
CREATE UNIQUE INDEX IF NOT EXISTS summary_guest_reactions_one_love_per_token
  ON public.summary_guest_reactions (sit_id, token_hash)
  WHERE kind = 'love';

-- One note per shared link per booking (send-once, as in build #44).
CREATE UNIQUE INDEX IF NOT EXISTS summary_guest_reactions_one_note_per_token
  ON public.summary_guest_reactions (sit_id, token_hash)
  WHERE kind = 'note';

CREATE INDEX IF NOT EXISTS summary_guest_reactions_sit_id_idx ON public.summary_guest_reactions (sit_id);

ALTER TABLE public.summary_guest_reactions ENABLE ROW LEVEL SECURITY;

-- Participants read; the family member moderates. There is NO
-- insert or update policy on purpose: the service-role react
-- function is the only writer.
GRANT SELECT, DELETE ON public.summary_guest_reactions TO authenticated;

DROP POLICY IF EXISTS "Sit participants can view guest reactions" ON public.summary_guest_reactions;
CREATE POLICY "Sit participants can view guest reactions"
  ON public.summary_guest_reactions FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.sits s
    WHERE s.id = summary_guest_reactions.sit_id
      AND (s.family_member_id = auth.uid()
        OR s.caregiver_member_id = auth.uid()
        OR s.co_parent_member_id = auth.uid())
  ));

DROP POLICY IF EXISTS "Family member can remove guest reactions" ON public.summary_guest_reactions;
CREATE POLICY "Family member can remove guest reactions"
  ON public.summary_guest_reactions FOR DELETE
  USING (EXISTS (
    SELECT 1 FROM public.sits s
    WHERE s.id = summary_guest_reactions.sit_id
      AND s.family_member_id = auth.uid()
  ));
