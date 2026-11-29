-- ============================================================================
-- Opeari v1 rebuild — PORT FROM CONCEPT + ToS CONSENT COLUMNS
-- ============================================================================
-- APPLIED to the main project (opeari-beta-2025-12,
-- ref ycrxnejxvdghseygrnve) on 2026-11-28 and verified by read-back:
-- 5 consent columns on members, member_schedule table + its policy,
-- and increment_referral_count all present live.
--
-- Contents:
--   1. public.member_schedule — exists only in the concept project
--      (opeari-concept-testing-beta-2025-06-12, ref rvostbkbbddbgcnxqchv);
--      DDL captured from that project on 2026-11-27, including its
--      constraints, RLS flag and policy. NOTE: its foreign key references
--      public.members(id), which exists in main with the same shape.
--   2. public.increment_referral_count(text) — RPC that exists only in the
--      concept project; definition captured verbatim (pg_get_functiondef).
--   3. ToS / privacy consent columns on public.members — taken from the
--      repo-root file supabase_tos_consent.sql (branch main), which was
--      never run against the main project.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. member_schedule (from concept project)
-- ----------------------------------------------------------------------------

CREATE TABLE public.member_schedule (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  member_id uuid,
  day_of_week integer NOT NULL,
  time_slot text NOT NULL,
  created_at timestamp with time zone DEFAULT now()
);

ALTER TABLE public.member_schedule ADD CONSTRAINT member_schedule_pkey PRIMARY KEY (id);
ALTER TABLE public.member_schedule ADD CONSTRAINT member_schedule_member_id_day_of_week_time_slot_key UNIQUE (member_id, day_of_week, time_slot);
ALTER TABLE public.member_schedule ADD CONSTRAINT member_schedule_day_of_week_check CHECK (((day_of_week >= 0) AND (day_of_week <= 6)));
ALTER TABLE public.member_schedule ADD CONSTRAINT member_schedule_time_slot_check CHECK ((time_slot = ANY (ARRAY['morning'::text, 'afternoon'::text, 'evening'::text])));
ALTER TABLE public.member_schedule ADD CONSTRAINT member_schedule_member_id_fkey FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE;

ALTER TABLE public.member_schedule ENABLE ROW LEVEL SECURITY;
-- Policy captured from the concept project. It was defined with a USING
-- clause only; for FOR ALL policies Postgres applies the USING expression
-- as the check for new rows as well, so this reproduces it faithfully.
CREATE POLICY "Users can manage own schedule" ON public.member_schedule FOR ALL TO public USING ((member_id = auth.uid()));

-- ----------------------------------------------------------------------------
-- 2. increment_referral_count (from concept project)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.increment_referral_count(ref_code text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  UPDATE members 
  SET referral_count = referral_count + 1
  WHERE referral_code = ref_code;
END;
$function$;

-- ----------------------------------------------------------------------------
-- 3. ToS / privacy consent columns on public.members
--    (source: supabase_tos_consent.sql at repo root, branch main)
-- ----------------------------------------------------------------------------
ALTER TABLE public.members
ADD COLUMN IF NOT EXISTS tos_accepted_at timestamptz,
ADD COLUMN IF NOT EXISTS tos_version text,
ADD COLUMN IF NOT EXISTS privacy_accepted_at timestamptz,
ADD COLUMN IF NOT EXISTS privacy_version text,
ADD COLUMN IF NOT EXISTS liability_acknowledged_at timestamptz;

COMMENT ON COLUMN public.members.tos_accepted_at IS 'Timestamp when user accepted Terms of Service';
COMMENT ON COLUMN public.members.tos_version IS 'Version of ToS accepted (e.g., "2026-01-25")';
COMMENT ON COLUMN public.members.privacy_accepted_at IS 'Timestamp when user accepted Privacy Policy';
COMMENT ON COLUMN public.members.privacy_version IS 'Version of Privacy Policy accepted';
COMMENT ON COLUMN public.members.liability_acknowledged_at IS 'Timestamp when user acknowledged liability disclaimer';

