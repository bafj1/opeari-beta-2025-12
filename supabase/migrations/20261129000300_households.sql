-- 20261129000300_households.sql
-- Family record, stage 1 (Build: V2 Build A, applied live 2026-11-29).
--
-- RECONSTRUCTED 2026-11-29 from the production project's live schema
-- (information_schema / pg_catalog reads against opeari-beta-2025-12).
-- The original file was applied live but never committed; this file
-- reproduces the live objects exactly: households + household_members
-- tables, kids.household_id, is_household_member(), RLS and policies.
-- The live backfill (one household for the founder family) is data, not
-- schema, and is intentionally not reproduced here.
--
-- BROUGHT INTO THIS TREE 2026-12-01 (Batch 2, "work through all 40"):
-- content taken verbatim from the open PR #39 branch
-- (paperwork-households-migration), same filename, so the chain sorts
-- it exactly where it sits in the live apply order — after build22
-- (20261129000200) and before build25 (20261129000400). Placement
-- matters: build30 (20261129000800) FK-references public.households,
-- and wave2 (20261201000100) adds households.emergency_contact_2_*
-- columns behind an existence guard — with this file here, a
-- from-scratch rebuild creates households first and wave2's guarded
-- block applies the columns instead of skipping them.
--
-- ONLY deviation from the PR #39 text: idempotency guards (IF NOT
-- EXISTS on the tables / index / kids column, a pg_constraint check
-- around the kids FK, DROP POLICY IF EXISTS before each CREATE
-- POLICY). Semantics are unchanged; the guards make applying this
-- file to production — where every object already exists live — a
-- no-op instead of an error. On a fresh staging rebuild the guards
-- never trigger and the objects are created exactly as on PR #39.
--
-- KNOWN GAP (reported, not silently patched): the live kids table
-- also carries index kids_household_idx on (household_id), read from
-- pg_indexes 2026-12-01; this file as reconstructed on PR #39 does
-- not create it. Rather than alter this file's semantics, that index
-- is captured in 20261201000400_batch2.sql §3 with the other missing
-- indexes.

CREATE TABLE IF NOT EXISTS public.households (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    display_name text,
    address text,
    neighborhood text,
    zip_code text,
    has_parking boolean,
    home_type text,
    home_notes text,
    home_terrain text,
    home_allergies text[],
    home_allergy_notes text,
    emergency_contact_name text,
    emergency_contact_relationship text,
    emergency_contact_phone text,
    created_at timestamp with time zone NOT NULL DEFAULT now(),
    updated_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT households_pkey PRIMARY KEY (id)
);

CREATE TABLE IF NOT EXISTS public.household_members (
    household_id uuid NOT NULL,
    member_id uuid NOT NULL,
    role_in_household text NOT NULL DEFAULT 'parent',
    is_admin boolean NOT NULL DEFAULT false,
    joined_at timestamp with time zone NOT NULL DEFAULT now(),
    CONSTRAINT household_members_pkey PRIMARY KEY (household_id, member_id),
    CONSTRAINT household_members_household_id_fkey
        FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE CASCADE,
    CONSTRAINT household_members_member_id_fkey
        FOREIGN KEY (member_id) REFERENCES public.members(id) ON DELETE CASCADE,
    CONSTRAINT household_members_role_in_household_check
        CHECK (role_in_household IN ('parent', 'guardian', 'other'))
);

CREATE INDEX IF NOT EXISTS household_members_member_idx
    ON public.household_members (member_id);

ALTER TABLE public.kids
    ADD COLUMN IF NOT EXISTS household_id uuid;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'kids_household_id_fkey'
    ) THEN
        ALTER TABLE public.kids
            ADD CONSTRAINT kids_household_id_fkey
            FOREIGN KEY (household_id) REFERENCES public.households(id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.is_household_member(p_household_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
    select exists (
        select 1
        from public.household_members
        where household_id = p_household_id
          and member_id = auth.uid()
    );
$function$;

ALTER TABLE public.households ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.household_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS households_select_member ON public.households;
CREATE POLICY households_select_member ON public.households
    FOR SELECT TO authenticated
    USING (is_household_member(id));

DROP POLICY IF EXISTS households_insert_authenticated ON public.households;
CREATE POLICY households_insert_authenticated ON public.households
    FOR INSERT TO authenticated
    WITH CHECK (true);

DROP POLICY IF EXISTS households_update_member ON public.households;
CREATE POLICY households_update_member ON public.households
    FOR UPDATE TO authenticated
    USING (is_household_member(id))
    WITH CHECK (is_household_member(id));

DROP POLICY IF EXISTS households_delete_member ON public.households;
CREATE POLICY households_delete_member ON public.households
    FOR DELETE TO authenticated
    USING (is_household_member(id));

DROP POLICY IF EXISTS household_members_select ON public.household_members;
CREATE POLICY household_members_select ON public.household_members
    FOR SELECT TO authenticated
    USING ((member_id = auth.uid()) OR is_household_member(household_id));

DROP POLICY IF EXISTS household_members_insert ON public.household_members;
CREATE POLICY household_members_insert ON public.household_members
    FOR INSERT TO authenticated
    WITH CHECK ((member_id = auth.uid()) OR is_household_member(household_id));

DROP POLICY IF EXISTS household_members_update ON public.household_members;
CREATE POLICY household_members_update ON public.household_members
    FOR UPDATE TO authenticated
    USING ((member_id = auth.uid()) OR is_household_member(household_id))
    WITH CHECK ((member_id = auth.uid()) OR is_household_member(household_id));

DROP POLICY IF EXISTS household_members_delete ON public.household_members;
CREATE POLICY household_members_delete ON public.household_members
    FOR DELETE TO authenticated
    USING ((member_id = auth.uid()) OR is_household_member(household_id));

-- Additive: co-parents in the same household can read the household's kids.
DROP POLICY IF EXISTS kids_select_household ON public.kids;
CREATE POLICY kids_select_household ON public.kids
    FOR SELECT TO authenticated
    USING ((household_id IS NOT NULL) AND is_household_member(household_id));
