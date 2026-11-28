-- ============================================================================
-- Opeari v1 rebuild — SIT CORE: confirmed sits + sit-day updates
-- ============================================================================
-- Additive only: CREATE TABLE / CREATE INDEX / CREATE POLICY, plus
-- ENABLE ROW LEVEL SECURITY on the two NEW tables. No existing table is
-- altered or dropped, and no existing policy is changed.
--
-- A `sits` row is created the moment a caregiver accepts a family's request
-- (a care_needs row + an interest_requests row with status 'accepted').
-- From then on the sits row is the single source of truth for the sit:
-- both home screens and the sit page read it, and nobody re-derives the
-- sit from the request. Date, times and the children's first names are
-- copied from the care_need at creation (children travel in the need's
-- notes_for_caregiver — care_needs has no child column).
--
-- `sit_updates` is the sit-day feed: arrival, meals, naps, activities,
-- photos, notes and the end-of-sit summary. The caregiver writes it;
-- both participants read it.
--
-- One narrowly-scoped SELECT policy is added on public.kids so the sit's
-- caregiver can read the packet (allergies, nap schedule, routines) for
-- the children of a family she has a sit with. Staged disclosure is the
-- sit relationship itself: no sit, no access. Every other kids policy is
-- unchanged and kids stay owner-only for everyone else.
-- ============================================================================

CREATE TABLE public.sits (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  care_need_id uuid NOT NULL,
  family_member_id uuid NOT NULL,
  caregiver_member_id uuid NOT NULL,
  status text DEFAULT 'confirmed'::text NOT NULL,
  sit_date date,
  start_time time without time zone,
  end_time time without time zone,
  children_names text,
  arrived_at timestamp with time zone,
  summary_text text,
  meals_text text,
  nap_text text,
  mood text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT sits_pkey PRIMARY KEY (id),
  CONSTRAINT sits_care_need_caregiver_unique UNIQUE (care_need_id, caregiver_member_id),
  CONSTRAINT sits_status_check CHECK ((status = ANY (ARRAY['confirmed'::text, 'in_progress'::text, 'completed'::text, 'cancelled'::text]))),
  CONSTRAINT sits_care_need_id_fkey FOREIGN KEY (care_need_id) REFERENCES public.care_needs(id) ON DELETE CASCADE,
  CONSTRAINT sits_family_member_id_fkey FOREIGN KEY (family_member_id) REFERENCES public.members(id) ON DELETE CASCADE,
  CONSTRAINT sits_caregiver_member_id_fkey FOREIGN KEY (caregiver_member_id) REFERENCES public.members(id) ON DELETE CASCADE
);

CREATE TABLE public.sit_updates (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  sit_id uuid NOT NULL,
  author_member_id uuid NOT NULL,
  kind text NOT NULL,
  body text,
  photo_url text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT sit_updates_pkey PRIMARY KEY (id),
  CONSTRAINT sit_updates_kind_check CHECK ((kind = ANY (ARRAY['arrival'::text, 'photo'::text, 'meal'::text, 'nap'::text, 'activity'::text, 'note'::text, 'summary'::text]))),
  CONSTRAINT sit_updates_sit_id_fkey FOREIGN KEY (sit_id) REFERENCES public.sits(id) ON DELETE CASCADE,
  CONSTRAINT sit_updates_author_member_id_fkey FOREIGN KEY (author_member_id) REFERENCES public.members(id) ON DELETE CASCADE
);

CREATE INDEX sits_family_member_id_idx ON public.sits (family_member_id);
CREATE INDEX sits_caregiver_member_id_idx ON public.sits (caregiver_member_id);
CREATE INDEX sit_updates_sit_id_created_idx ON public.sit_updates (sit_id, created_at);

ALTER TABLE public.sits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sit_updates ENABLE ROW LEVEL SECURITY;

-- ── sits policies ─────────────────────────────────────────────────────────
-- Both participants read their own sits.
CREATE POLICY "Sit participants can view their sits" ON public.sits
  FOR SELECT TO authenticated
  USING ((auth.uid() = family_member_id) OR (auth.uid() = caregiver_member_id));

-- The caregiver creates the sit row when she accepts a request.
CREATE POLICY "Caregiver creates sit on accept" ON public.sits
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = caregiver_member_id);

-- Only the caregiver moves a sit through its day (arrival, status,
-- summary). Families never write the sit row.
CREATE POLICY "Caregiver updates her sits" ON public.sits
  FOR UPDATE TO authenticated
  USING (auth.uid() = caregiver_member_id)
  WITH CHECK (auth.uid() = caregiver_member_id);

-- ── sit_updates policies ──────────────────────────────────────────────────
-- Both participants read the feed for their sits.
CREATE POLICY "Sit participants can view updates" ON public.sit_updates
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.sits s
    WHERE s.id = sit_updates.sit_id
      AND (s.family_member_id = auth.uid() OR s.caregiver_member_id = auth.uid())
  ));

-- Only the sit's caregiver writes updates, and only as herself.
CREATE POLICY "Caregiver writes sit updates" ON public.sit_updates
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = author_member_id
    AND EXISTS (
      SELECT 1 FROM public.sits s
      WHERE s.id = sit_updates.sit_id
        AND s.caregiver_member_id = auth.uid()
    )
  );

-- ── kids packet access ────────────────────────────────────────────────────
-- A caregiver with a sit for a family can read that family's kids rows
-- (the packet). Scoped entirely to the sit relationship.
CREATE POLICY "kids_select_for_sit_caregiver" ON public.kids
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.sits s
    WHERE s.family_member_id = kids.user_id
      AND s.caregiver_member_id = auth.uid()
  ));
