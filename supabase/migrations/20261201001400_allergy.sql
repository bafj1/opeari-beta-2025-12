-- ============================================================================
-- Structured allergies + FARE protocol + G-J fields (2026-12-01)
-- ============================================================================
-- From the incorporation plan's STRUCTURED ALLERGIES item and the
-- round 2 worst-day gap G-J. Until now a child's allergy lived in
-- two loose places: kids.allergies (a text[] of names, rendered as
-- chips) and kids.allergy_notes (the family's free text, rendered
-- verbatim). A sitter facing a real reaction had to improvise the
-- medical part from prose. This migration adds STRUCTURE beside the
-- prose — it replaces nothing:
--
--   1. allergy_details (jsonb, default '[]'): one object per
--      allergen the family has structured —
--        { "allergen": "Eggs",
--          "severity": "mild" | "moderate" | "severe" | null,
--          "safe_forms": "baked in muffins and cakes" | null,
--          "avoid_forms": "scrambled, fried, lightly cooked" | null }
--      The allergen string matches the family's entry in
--      kids.allergies (a canonical list pick or their own words).
--      JSONB on the kids row, not a child table: the kids row is
--      already the unit every surface loads in one query, its RLS
--      already governs who can read a child's facts, and a second
--      table would need its own policies and joins on the care
--      page's hottest read. Severity 'severe' is the anaphylaxis
--      flag — it is what raises the FARE emergency panel on the
--      care page (client-rendered; no schema consequence here).
--
--   2. G-J named fields: pediatrician_name / pediatrician_phone and
--      medication_notes / medication_location ("EpiPen Jr, two-pack"
--      / "kitchen drawer by the fridge") on the child record. Per
--      child, not per household: siblings can have different
--      pediatricians and different medications, and the care page
--      already reads the kids rows. They surface in the care page's
--      emergency lines beside the contacts.
--
--   3. Feeding for under-2s (plan addendum): feeding_type
--      ('breast_milk' | 'formula' | 'whole_milk' | 'other') +
--      feeding_notes (brand, amounts — the family's words). Cow's
--      milk stays a standard allergen to confirm with the family,
--      never an assumption; this field records what the family
--      actually said.
--
-- HARD CONSTRAINT (founder direction, 2026-12-01): NO data is
-- written to any existing row. Kit's allergy_notes — and every
-- family's — stays byte-for-byte what the family wrote. The
-- structured rendering is additive: surfaces show the structured
-- lines only where a family has filled them in, and the free text
-- keeps displaying exactly as written either way. A structured
-- rewording of any child's note is the parent's own edit, never a
-- migration.
--
-- Idempotent throughout (Round 5 lesson): ADD COLUMN IF NOT EXISTS,
-- and the feeding_type check is dropped-and-recreated so a re-run
-- against a partially applied database converges.
-- ============================================================================

ALTER TABLE public.kids
    ADD COLUMN IF NOT EXISTS allergy_details jsonb NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS pediatrician_name text,
    ADD COLUMN IF NOT EXISTS pediatrician_phone text,
    ADD COLUMN IF NOT EXISTS medication_notes text,
    ADD COLUMN IF NOT EXISTS medication_location text,
    ADD COLUMN IF NOT EXISTS feeding_type text,
    ADD COLUMN IF NOT EXISTS feeding_notes text;

ALTER TABLE public.kids
    DROP CONSTRAINT IF EXISTS kids_feeding_type_check;
ALTER TABLE public.kids
    ADD CONSTRAINT kids_feeding_type_check
    CHECK (feeding_type IS NULL OR feeding_type IN ('breast_milk', 'formula', 'whole_milk', 'other'));

COMMENT ON COLUMN public.kids.allergy_details IS
    'Per-allergen structure beside allergies[]/allergy_notes: [{allergen, severity (mild|moderate|severe), safe_forms, avoid_forms}]. severity=severe raises the FARE panel on the care page. Additive only — never replaces the family''s free-text note.';
COMMENT ON COLUMN public.kids.medication_location IS
    'G-J: where the child''s medication lives in the home, in the family''s words (e.g. "kitchen drawer by the fridge"). Shown in the care page emergency lines and, for a severe allergy, inside the FARE panel.';
COMMENT ON COLUMN public.kids.feeding_type IS
    'Under-2 feeding: breast_milk | formula | whole_milk | other. Details (brand, amounts) live in feeding_notes, in the family''s words.';
