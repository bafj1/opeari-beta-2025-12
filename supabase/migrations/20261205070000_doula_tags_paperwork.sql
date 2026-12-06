-- ════════════════════════════════════════════════════════════════
-- 20261205070000 — Doula paperwork facts, FOLDED (caretaker
-- services step 3, 2026-12-05; fold executed 2026-12-05 late)
--
-- This is PR #85's migration, folded per verifier finding F1
-- after PR #84 (profile offerings) merged first. The original
-- 20261205050000_doula_tags_paperwork.sql carried a DIVERGENT
-- body of get_caregiver_profile_facts (the 20261203002900 base
-- + step 3's three keys) which would have erased PR #84's
-- 'offerings' / 'due_window' facts on any database where #84
-- had landed — including production. That file is DELETED from
-- the branch; this file replaces it. Do not resurrect it.
--
-- §1  caregiver_profiles.doula_paperwork text[] — the checked
--     facts about what reimbursement paperwork the caregiver
--     can provide a family. Canonical values, validated at the
--     app layer exactly like service_interests / help_with:
--       'provides_receipts'   Provides receipts for reimbursement
--       'hsa_fsa_paperwork'   HSA/FSA paperwork
--       'employer_benefits'   Employer benefits (Progyny, Carrot)
--       'medi_cal_enrolled'   Medi-Cal enrolled
--     These are the caregiver's own statements about HER
--     paperwork (Medi-Cal enrollment is a fact about the doula,
--     never a platform claim). Information only: Opeari does
--     not bill insurance and does not handle reimbursements,
--     and nothing in this build says otherwise. (The ADD COLUMN
--     no-ops where PR #84 already carried the column IF NOT
--     EXISTS; the definition is identical.)
--
-- §2  get_caregiver_profile_facts: CREATE OR REPLACE with
--     production's live UNION body verbatim — the §5 base of
--     20261203002900 + PR #84's 'offerings' / 'due_window'
--     extension + step 3's 'service_type' / 'has_doula_offering'
--     / 'doula_paperwork' computation (17 keys) — with exactly
--     ONE change, verifier finding F2: the paperwork
--     aggregation dedupes before ordering (the unnest is
--     wrapped in a SELECT DISTINCT subquery filtered to the
--     canonical four), so a stored duplicate can no longer
--     render twice on a profile. The members_preview row rule,
--     the test-account rule, the certification proof filter
--     and every other returned key are byte-identical to
--     production's live body.
--
-- GRANT / POLICY CHANGES IN THIS FILE (explicit, for the
-- weekly grant-diff probe):
--   · COLUMN caregiver_profiles.doula_paperwork (carried):
--     rides the table's existing grants and RLS
--     (own-row-only) — no change.
--   · FUNCTION get_caregiver_profile_facts(uuid): CREATE OR
--     REPLACE; grants re-asserted verbatim (REVOKE EXECUTE
--     from PUBLIC, anon; GRANT EXECUTE to authenticated,
--     service_role). No new grants.
-- Rehearsed on staging (kuqiukfyenuyxkwnttcb) 2026-12-05.
-- ════════════════════════════════════════════════════════════════

-- ── §1 ── The paperwork facts column ───────────────────────────
alter table public.caregiver_profiles
    add column if not exists doula_paperwork text[] not null default '{}';

comment on column public.caregiver_profiles.doula_paperwork is
    'Doula paperwork facts (2026-12-05): what reimbursement paperwork the caregiver can provide a family. Canonical values: provides_receipts, hsa_fsa_paperwork, employer_benefits, medi_cal_enrolled. The caregiver''s own statements, shown on her profile only while she has a doula/overnight offering. Information only — Opeari never bills insurance or handles reimbursements.';

-- ── §2 ── The one door: the union body + the F2 dedupe ────────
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
    -- Profile offerings (2026-12-05)
    v_named text[] := '{}';
    v_has_unspecified boolean := false;
    v_fam text[] := '{}';
    v_effective text[] := '{}';
    v_offerings text[] := '{}';
    -- Step 3 (doula paperwork), union body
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
           languages, service_type, service_interests, doula_paperwork,
           due_window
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
      FROM (SELECT DISTINCT x
              FROM unnest(COALESCE(v_prof.doula_paperwork, '{}'::text[])) AS x
             WHERE x = ANY (ARRAY['provides_receipts', 'hsa_fsa_paperwork', 'employer_benefits', 'medi_cal_enrolled'])) AS deduped;

    v_has_doula :=
        COALESCE(v_prof.service_type, '') IN ('birth_doula', 'postpartum_doula', 'night_nurse')
        OR COALESCE(v_prof.service_interests, '{}'::text[]) && ARRAY['birth_doula', 'postpartum_doula', 'night_nurse'];

    -- Profile offerings (2026-12-05): the display list for the
    -- "Care I offer" row, computed here so the rule lives in one
    -- place. Only VISIBLE endorsements count (a referral whose
    -- referrer declined to share unlocks no public display).
    -- An endorsement naming offerings contributes exactly those;
    -- an unspecified one ('{}') contributes the childcare family
    -- — the historical default — refined by the caregiver's own
    -- stated granularity when she gave one.
    SELECT COALESCE(array_agg(DISTINCT s), '{}')
      INTO v_named
      FROM public.endorsements e, unnest(e.services) AS s
     WHERE e.recipient_id = p_member_id
       AND COALESCE(e.is_visible, true);

    SELECT EXISTS (
        SELECT 1 FROM public.endorsements e
         WHERE e.recipient_id = p_member_id
           AND COALESCE(e.is_visible, true)
           AND cardinality(e.services) = 0
    ) INTO v_has_unspecified;

    v_effective := v_named;
    IF v_has_unspecified THEN
        SELECT COALESCE(array_agg(x), '{}')
          INTO v_fam
          FROM (
            SELECT 'babysitting' AS x
             WHERE 'babysitting' = ANY (COALESCE(v_prof.service_interests, '{}'::text[]))
            UNION ALL
            SELECT 'nanny' AS x
             WHERE 'nanny' = ANY (COALESCE(v_prof.service_interests, '{}'::text[]))
          ) q;
        IF cardinality(v_fam) = 0 THEN
            v_fam := ARRAY['babysitting', 'nanny'];
        END IF;
        v_effective := v_effective || v_fam;
    END IF;

    FOREACH v_key IN ARRAY ARRAY['babysitting', 'nanny', 'birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care'] LOOP
        IF v_key = ANY (v_effective) THEN
            v_offerings := v_offerings || v_key;
        END IF;
    END LOOP;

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
        'doula_paperwork', COALESCE(to_jsonb(v_paperwork), '[]'::jsonb),
        'offerings', to_jsonb(v_offerings),
        'due_window', v_prof.due_window
    );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_caregiver_profile_facts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_caregiver_profile_facts(uuid) TO authenticated, service_role;
