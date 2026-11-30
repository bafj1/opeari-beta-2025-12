-- Build #44: summary reactions — the parents' care summary gets its
-- actions, and one of them is responding to the sitter.
--
-- Founder requirement (2026-11-29): "the option to download save and
-- react to caretaker. Remember that element." The keepsake already
-- had Share and Save as PDF; this build adds the reaction half. A
-- parent who receives a beautiful summary can answer it from the
-- summary itself: a heart ("Loved it") and an optional short
-- thank-you note. The sitter sees both on her own view of the
-- completed care page — the recognition loop the summary exists to
-- create: she sends a good day, she hears back about it.
--
-- New table public.sit_reactions:
--   kind 'love' — the heart. One per person per booking (partial
--     unique index), removable by its author (undo the heart).
--   kind 'note' — a thank-you note (note text required). Notes are
--     send-once in v1: not editable, not deletable from the UI.
--
-- Access (RLS, following the sit_updates pattern — EXISTS against
-- the sits row):
--   SELECT — the booking's participants only: family member,
--     co-parent, and the caregiver.
--   INSERT — the family side only (the booking's family member and
--     its co-parent), and only as themselves
--     (from_member_id = auth.uid()). The caregiver cannot react to
--     her own summary; non-participants cannot react at all.
--   DELETE — the author only (the undo path).
--
-- Co-parent access decision: a co-parent may react at ANY access
-- level, including 'view'. The access levels govern care data —
-- viewing, editing, accepting, cancelling a request. A reaction
-- edits no care data; it is appreciation directed at the sitter,
-- and a view-only co-parent is exactly the person who received the
-- summary and wants to answer it. Gating gratitude behind an edit
-- permission would be the wrong product call.
--
-- The caregiver notification is created by the app on a successful
-- insert (the existing notifications INSERT policy already requires
-- from_user_id = auth.uid()); no trigger, so a reaction can never
-- double-notify and an undo never notifies.

CREATE TABLE public.sit_reactions (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  sit_id uuid NOT NULL,
  from_member_id uuid NOT NULL,
  kind text NOT NULL,
  note text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT sit_reactions_pkey PRIMARY KEY (id),
  CONSTRAINT sit_reactions_sit_id_fkey FOREIGN KEY (sit_id) REFERENCES public.sits(id) ON DELETE CASCADE,
  CONSTRAINT sit_reactions_from_member_id_fkey FOREIGN KEY (from_member_id) REFERENCES public.members(id) ON DELETE CASCADE,
  CONSTRAINT sit_reactions_kind_check CHECK ((kind = ANY (ARRAY['love'::text, 'note'::text]))),
  CONSTRAINT sit_reactions_note_check CHECK (
    (kind = 'love'::text AND note IS NULL)
    OR (kind = 'note'::text AND note IS NOT NULL AND length(btrim(note)) > 0)
  )
);

-- One heart per person per booking.
CREATE UNIQUE INDEX sit_reactions_one_love_per_member
  ON public.sit_reactions (sit_id, from_member_id)
  WHERE kind = 'love';

CREATE INDEX sit_reactions_sit_id_idx ON public.sit_reactions (sit_id);

ALTER TABLE public.sit_reactions ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE ON public.sit_reactions TO authenticated;

CREATE POLICY "Sit participants can view reactions"
  ON public.sit_reactions FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.sits s
    WHERE s.id = sit_reactions.sit_id
      AND (s.family_member_id = auth.uid()
        OR s.caregiver_member_id = auth.uid()
        OR s.co_parent_member_id = auth.uid())
  ));

CREATE POLICY "Family side can add reactions"
  ON public.sit_reactions FOR INSERT TO authenticated
  WITH CHECK (
    from_member_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.sits s
      WHERE s.id = sit_reactions.sit_id
        AND (s.family_member_id = auth.uid()
          OR s.co_parent_member_id = auth.uid())
    )
  );

CREATE POLICY "Members can remove their own reactions"
  ON public.sit_reactions FOR DELETE
  USING (from_member_id = auth.uid());
