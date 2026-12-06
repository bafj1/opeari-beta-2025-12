-- ════════════════════════════════════════════════════════════════
-- 20261205050000 — Doula paperwork facts (caretaker services
-- step 3, 2026-12-05)
--
-- Breada approved the caretaker-services platform design on
-- 2026-12-05 (design note §4): endorsement tags adapt per
-- offering (app-layer only — strength_tags already stores them),
-- and doulas / overnight newborn caregivers get a profile field
-- set: certification with proof on file (already shipped,
-- 20261203002900 — unchanged here) plus reimbursement-paperwork
-- facts.
--
-- §1  caregiver_profiles.doula_paperwork text[] — the checked
--     facts about what reimbursement paperwork the caregiver can
--     provide a family. Canonical values, validated at the app
--     layer exactly like service_interests / help_with:
--       'provides_receipts'   Provides receipts for reimbursement
--       'hsa_fsa_paperwork'   HSA/FSA paperwork
--       'employer_benefits'   Employer benefits (Progyny, Carrot)
--       'medi_cal_enrolled'   Medi-Cal enrolled
--     These are the caregiver's own statements about HER
--     paperwork (Medi-Cal enrollment is a fact about the doula,
--     never a platform claim). Information only: Opeari does not
--     bill insurance and does not handle reimbursements, and
--     nothing in this build says otherwise.
--
-- §2  get_caregiver_profile_facts: CREATE OR REPLACE with the
--     20261203002900 body verbatim plus three additions to the
--     returned object —
--       'service_type'      the profile's primary service type
--       'has_doula_offering' true when the caregiver has a doula
--                           or overnight offering: her primary
--                           service type is a doula kind, or her
--                           service_interests raise a doula hand.
--                           (The raw interests array does NOT
--                           travel — only this derived boolean.)
--       'doula_paperwork'   the stored facts, filtered here to
--                           the canonical four, in canonical
--                           order — an unknown stored value is
--                           never displayed.
--     The members_preview row rule, the test-account rule, the
--     certification proof filter and every existing key are
--     unchanged. When step 2's endorsement-per-offering data
--     lands, the gate can tighten to endorsed offerings; the
--     shape of this object does not need to change for that.
--
-- GRANT / POLICY CHANGES IN THIS FILE (explicit, for the weekly
-- grant-diff probe):
--   · COLUMN caregiver_profiles.doula_paperwork (new): rides the
--     table's existing grants and RLS (own-row-only) — no change.
--   · FUNCTION get_caregiver_profile_facts(uuid): CREATE OR
--     REPLACE; grants re-asserted verbatim (REVOKE EXECUTE from
--     PUBLIC, anon; GRANT EXECUTE to authenticated,
--     service_role). No new grants.
-- ════════════════════════════════════════════════════════════════

-- ── §1 ── The paperwork facts column ───────────────────────────
alter table public.caregiver_profiles
    add column if not exists doula_paperwork text[] not null default '{}';

comment on column public.caregiver_profiles.doula_paperwork is
    'Doula paperwork facts (2026-12-05): what reimbursement paperwork the caregiver can provide a family. Canonical values: provides_receipts, hsa_fsa_paperwork, employer_benefits, medi_cal_enrolled. The caregiver''s own statements, shown on her profile only while she has a doula/overnight offering. Information only — Opeari never bills insurance or handles reimbursements.';

-- ── §2 ── The one door, extended ───────────────────────────────
CREATE OR REPLACE FUNCTION public.get_caregiver_profile_facts(p_member_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_caller uuid := auth.uid();
    v_target record;
    v_prof record;
    v_proof_keys text[] := '{}';
    v_stated jsonb := '[]'::jsonb;
    v_documented jsonb := '[]'::jsonb;
    v_stated_count integer := 0;
    v_proven_count integer := 0;
    v_entry jsonb;
    v_name text;
    v_key text;
    v_seen text[] := '{}';
    v_paperwork text[] := '{}';
    v_has_doula boolean := false;
BEGIN
    IF v_caller IS NULL OR p_member_id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT id, role, is_test INTO v_target
      FROM public.members
     WHERE id = p_member_id;
    IF NOT FOUND OR v_target.role NOT IN ('caregiver', 'both') THEN
        RETURN NULL;
    END IF;

    -- The members_preview row rule for test accounts: a test
    -- caregiver's facts are visible only to herself and to other
    -- test accounts, never to real members.
    IF COALESCE(v_target.is_test, false) AND v_caller <> p_member_id THEN
        IF NOT EXISTS (SELECT 1 FROM public.members me WHERE me.id = v_caller AND COALESCE(me.is_test, false)) THEN
            RETURN NULL;
        END IF;
    END IF;

    SELECT hourly_rate, rate_basis_children, transportation,
           years_experience, age_groups, education, certifications,
           languages, service_type, service_interests, doula_paperwork
      INTO v_prof
      FROM public.caregiver_profiles
     WHERE user_id = p_member_id;

    SELECT COALESCE(array_agg(cert_key), '{}')
      INTO v_proof_keys
      FROM public.caregiver_certification_documents
     WHERE user_id = p_member_id;

    v_stated := COALESCE(v_prof.certifications, '[]'::jsonb);
    IF jsonb_typeof(v_stated) <> 'array' THEN
        v_stated := jsonb_build_array(v_stated);
    END IF;

    FOR v_entry IN SELECT * FROM jsonb_array_elements(v_stated) LOOP
        v_name := CASE
            WHEN jsonb_typeof(v_entry) = 'string' THEN v_entry #>> '{}'
            WHEN jsonb_typeof(v_entry) = 'object' THEN v_entry ->> 'name'
            ELSE NULL
        END;
        IF v_name IS NULL OR btrim(v_name) = '' THEN
            CONTINUE;
        END IF;
        v_key := btrim(regexp_replace(lower(v_name), '[^a-z0-9]+', '_', 'g'), '_');
        IF v_key = '' OR v_key = ANY (v_seen) THEN
            CONTINUE;
        END IF;
        v_seen := v_seen || v_key;
        v_stated_count := v_stated_count + 1;
        IF v_key = ANY (v_proof_keys) THEN
            v_proven_count := v_proven_count + 1;
            v_documented := v_documented || jsonb_build_array(v_entry);
        END IF;
    END LOOP;

    -- Step 3: the paperwork facts leave only in canonical shape,
    -- and the offering gate is computed here so the raw
    -- service_interests array never travels to another member.
    SELECT COALESCE(array_agg(x ORDER BY array_position(
               ARRAY['provides_receipts', 'hsa_fsa_paperwork', 'employer_benefits', 'medi_cal_enrolled'], x)), '{}')
      INTO v_paperwork
      FROM unnest(COALESCE(v_prof.doula_paperwork, '{}'::text[])) AS x
     WHERE x = ANY (ARRAY['provides_receipts', 'hsa_fsa_paperwork', 'employer_benefits', 'medi_cal_enrolled']);

    v_has_doula :=
        COALESCE(v_prof.service_type, '') IN ('birth_doula', 'postpartum_doula', 'night_nurse')
        OR COALESCE(v_prof.service_interests, '{}'::text[]) && ARRAY['birth_doula', 'postpartum_doula', 'night_nurse'];

    RETURN jsonb_build_object(
        'hourly_rate', CASE WHEN v_prof.hourly_rate IS NULL THEN NULL ELSE to_jsonb(v_prof.hourly_rate::numeric) END,
        'rate_basis_children', v_prof.rate_basis_children,
        'transportation', v_prof.transportation,
        'years_experience', v_prof.years_experience,
        'age_groups', COALESCE(to_jsonb(v_prof.age_groups), '[]'::jsonb),
        'education', v_prof.education,
        'languages', COALESCE(to_jsonb(v_prof.languages), '[]'::jsonb),
        'certifications', v_documented,
        'proof_cert_keys', to_jsonb(v_proof_keys),
        'stated_cert_count', v_stated_count,
        'proven_cert_count', v_proven_count,
        'service_type', v_prof.service_type,
        'has_doula_offering', v_has_doula,
        'doula_paperwork', COALESCE(to_jsonb(v_paperwork), '[]'::jsonb)
    );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_caregiver_profile_facts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_caregiver_profile_facts(uuid) TO authenticated, service_role;
