-- ════════════════════════════════════════════════════════════
-- 20261208020000 — Caregiver preference intake (2026-12-08)
--
-- Breada's direction (2026-12-08): "the tech should be doing
-- this for her." The standardized caregiver intake she was
-- collecting by email (support@) becomes structured profile
-- data, stored on caregiver_profiles, edited in the same
-- Settings → Profile surface as every other caregiver fact —
-- one source of truth, never a separate form.
--
-- §1  New columns on caregiver_profiles:
--     * preferred_cities text[] — canonical South Bay city
--       names (the vocabulary lives in
--       src/lib/caregiverPreferences.ts, drawn from the cities
--       the app's ZIP database already names).
--     * preferred_cities_custom text[] — her own additions,
--       kept apart so the canonical list stays clean and both
--       stay queryable.
--     * max_travel_miles numeric + max_travel_unit text — the
--       HARD FILTER. A plain queryable column, on purpose:
--       matching compares it against zip_distance_miles(...)
--       exactly the way community previews compare against
--       community_radius_miles_for(...). Null = she has not
--       set a limit yet (NOT "no limit" — unset reads as
--       unknown, and the intake asks). The unit rides along
--       ('miles', the only unit the product speaks today) so
--       the stored pair is self-describing. NOTE: a dormant
--       members.max_travel_miles integer exists from the
--       baseline schema — no app code writes or displays it,
--       and its original semantics are unrecorded. The
--       caregiver's travel limit lives here, with the rest of
--       her matching facts on caregiver_profiles; the dormant
--       member column is flagged for a future cleanup rather
--       than silently repurposed.
--     * arrangement_types text[] — canonical values validated
--       at the app layer, exactly like service_interests:
--       full_time_nanny, part_time_nanny,
--       occasional_babysitting, long_term, flexible.
--     * hourly_rate_2_children / hourly_rate_3plus_children
--       numeric — the rate ladder. The 1-child rate stays
--       hourly_rate, the column every surface already reads;
--       these two extend it, they do not fork it.
--     * ideal_family text — her words, shown on her profile.
--     * prefer_not_to_take_on text — her words, matching-team
--       only: deliberately absent from
--       get_caregiver_profile_facts below, so it is never
--       served to other members.
--     Ages reuse the existing age_groups column and the
--     AGE_GROUPS vocabulary (lib/constants/careConstants);
--     recurring availability reuses members.schedule /
--     availability_days (the Schedule settings tab). Neither
--     gets a second store here.
--
-- §2  get_caregiver_profile_facts: the body below is the
--     CURRENT production body (migration 20261205090000) with
--     only the profile SELECT and the returned object extended
--     by the §1 display facts — no logic changes.
-- ════════════════════════════════════════════════════════════

-- §1 ─────────────────────────────────────────────────────────
ALTER TABLE public.caregiver_profiles
  ADD COLUMN IF NOT EXISTS preferred_cities text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS preferred_cities_custom text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS max_travel_miles numeric,
  ADD COLUMN IF NOT EXISTS max_travel_unit text NOT NULL DEFAULT 'miles',
  ADD COLUMN IF NOT EXISTS arrangement_types text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS hourly_rate_2_children numeric,
  ADD COLUMN IF NOT EXISTS hourly_rate_3plus_children numeric,
  ADD COLUMN IF NOT EXISTS ideal_family text,
  ADD COLUMN IF NOT EXISTS prefer_not_to_take_on text;

ALTER TABLE public.caregiver_profiles
  DROP CONSTRAINT IF EXISTS caregiver_profiles_max_travel_unit_check;
ALTER TABLE public.caregiver_profiles
  ADD CONSTRAINT caregiver_profiles_max_travel_unit_check
  CHECK (max_travel_unit = 'miles');

ALTER TABLE public.caregiver_profiles
  DROP CONSTRAINT IF EXISTS caregiver_profiles_max_travel_miles_check;
ALTER TABLE public.caregiver_profiles
  ADD CONSTRAINT caregiver_profiles_max_travel_miles_check
  CHECK (max_travel_miles IS NULL OR (max_travel_miles > 0 AND max_travel_miles <= 200));

-- §2 ─────────────────────────────────────────────────────────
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
           due_window,
           preferred_cities, preferred_cities_custom,
           max_travel_miles, max_travel_unit, arrangement_types,
           hourly_rate_2_children, hourly_rate_3plus_children,
           ideal_family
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
            UNION ALL
            SELECT 'live_in_nanny' AS x
             WHERE 'live_in_nanny' = ANY (COALESCE(v_prof.service_interests, '{}'::text[]))
          ) q;
        IF cardinality(v_fam) = 0 THEN
            v_fam := ARRAY['babysitting', 'nanny'];
        END IF;
        v_effective := v_effective || v_fam;
    END IF;

    FOREACH v_key IN ARRAY ARRAY['babysitting', 'nanny', 'live_in_nanny', 'birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care'] LOOP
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
        'due_window', v_prof.due_window,
        -- Caregiver preference intake (2026-12-08): the stated
        -- preferences behind concierge matching, returned raw —
        -- the client maps canonical values to words. The
        -- prefer_not_to_take_on text is deliberately NOT here:
        -- it is matching-team data, read from her own row in
        -- Settings, never served to other members.
        'preferred_cities', COALESCE(to_jsonb(v_prof.preferred_cities), '[]'::jsonb),
        'preferred_cities_custom', COALESCE(to_jsonb(v_prof.preferred_cities_custom), '[]'::jsonb),
        'max_travel_miles', CASE WHEN v_prof.max_travel_miles IS NULL THEN NULL ELSE to_jsonb(v_prof.max_travel_miles::numeric) END,
        'max_travel_unit', v_prof.max_travel_unit,
        'arrangement_types', COALESCE(to_jsonb(v_prof.arrangement_types), '[]'::jsonb),
        'hourly_rate_2_children', CASE WHEN v_prof.hourly_rate_2_children IS NULL THEN NULL ELSE to_jsonb(v_prof.hourly_rate_2_children::numeric) END,
        'hourly_rate_3plus_children', CASE WHEN v_prof.hourly_rate_3plus_children IS NULL THEN NULL ELSE to_jsonb(v_prof.hourly_rate_3plus_children::numeric) END,
        'ideal_family', v_prof.ideal_family
    );
END;
$function$;
