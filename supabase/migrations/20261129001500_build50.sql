-- Build #50: reactions on individual care updates — the feed-level
-- half of the founder's reaction request. Build #44 shipped the
-- summary-level half ("Loved it" on the end-of-care summary); the
-- founder clarified (2026-11-29) that she also meant the individual
-- updates themselves: while care is happening, a parent reading the
-- feed wants to answer the meal, the nap, the photo — in the moment,
-- not only after the summary lands.
--
-- Design (UX inspo pass, 2026-11-29): ONE reaction kind — a heart.
-- Brightwheel's one-verb model: no tray, no picker, no set to learn.
-- The recognition lands on the sitter's own view of the very update
-- she posted ("Loved by Breada"), which is the retention mechanic;
-- the tap itself is just a reflex.
--
-- New table public.update_reactions:
--   kind 'heart' — the only kind (CHECK keeps it that way). One per
--     person per update (UNIQUE on sit_update_id + author), and
--     removable by its author (tap again to undo).
--
-- Access (RLS, mirroring sit_reactions from build #44 — EXISTS
-- against the sits row):
--   SELECT — the booking's participants only: family member,
--     co-parent, and the caregiver.
--   INSERT — the family side only (the booking's family member and
--     its co-parent), and only as themselves
--     (author_member_id = auth.uid()). The caregiver cannot react
--     to her own updates; non-participants cannot react at all.
--   DELETE — the author only (the undo path).
--
-- Co-parent access decision (same call as build #44): a co-parent
-- may react at ANY access level, including 'view'. The access
-- levels govern care data — viewing, editing, accepting,
-- cancelling a request. A reaction edits no care data; it is
-- appreciation directed at the sitter.
--
-- The caregiver notification is created by the app on a successful
-- insert (the existing notifications INSERT policy already requires
-- from_user_id = auth.uid()); no trigger, so a reaction can never
-- double-notify and an undo never notifies.

CREATE TABLE public.update_reactions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  sit_id uuid NOT NULL,
  sit_update_id uuid NOT NULL,
  author_member_id uuid NOT NULL,
  kind text DEFAULT 'heart'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT update_reactions_pkey PRIMARY KEY (id),
  CONSTRAINT update_reactions_sit_id_fkey FOREIGN KEY (sit_id) REFERENCES public.sits(id) ON DELETE CASCADE,
  CONSTRAINT update_reactions_sit_update_id_fkey FOREIGN KEY (sit_update_id) REFERENCES public.sit_updates(id) ON DELETE CASCADE,
  CONSTRAINT update_reactions_author_member_id_fkey FOREIGN KEY (author_member_id) REFERENCES public.members(id) ON DELETE CASCADE,
  CONSTRAINT update_reactions_kind_check CHECK ((kind = 'heart'::text)),
  CONSTRAINT update_reactions_one_heart_per_member UNIQUE (sit_update_id, author_member_id)
);

CREATE INDEX update_reactions_sit_id_idx ON public.update_reactions (sit_id);
CREATE INDEX update_reactions_sit_update_id_idx ON public.update_reactions (sit_update_id);

ALTER TABLE public.update_reactions ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE ON public.update_reactions TO authenticated;

CREATE POLICY "Sit participants can view update reactions"
  ON public.update_reactions FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.sits s
    WHERE s.id = update_reactions.sit_id
      AND (s.family_member_id = auth.uid()
        OR s.caregiver_member_id = auth.uid()
        OR s.co_parent_member_id = auth.uid())
  ));

CREATE POLICY "Family side can add update reactions"
  ON public.update_reactions FOR INSERT TO authenticated
  WITH CHECK (
    author_member_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.sits s
      WHERE s.id = update_reactions.sit_id
        AND (s.family_member_id = auth.uid()
          OR s.co_parent_member_id = auth.uid())
    )
  );

CREATE POLICY "Members can remove their own update reactions"
  ON public.update_reactions FOR DELETE
  USING (author_member_id = auth.uid());
