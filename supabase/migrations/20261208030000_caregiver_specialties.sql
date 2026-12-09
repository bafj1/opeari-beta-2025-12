-- Caregiver specialties (2026-12-08): one new column, and the
-- profile facts RPC learns to carry it.
--
-- Why: Opeari captures what KIND of care a caregiver offers
-- (the 7 service kinds), her credentials (proof-gated), and
-- what a referrer praised (strength tags) — but until now she
-- had nowhere to state the specific experience she brings:
-- sleep shaping, multiples, preemies, NICU time. Bornbir
-- profiles show exactly that, as a fixed platform vocabulary.
-- Breada's approved taxonomy (2026-12-07, 5 groups / 36
-- specialties) lives in src/lib/specialties.ts; this migration
-- is only its storage and its one display door.
--
-- What this adds:
--   * caregiver_profiles.specialties text[] — canonical picks
--     stored as snake_case keys from src/lib/specialties.ts,
--     validated at the app layer exactly like service_interests
--     / doula_paperwork. A free-text "Other" entry is stored
--     exactly as the caregiver typed it (the app suggests the
--     canonical label first when her words are close to one).
--     No backfill; pre-existing rows read NULL.
--   * get_caregiver_profile_facts returns the stored array
--     (deduped, first-stated order) under 'specialties'. The
--     body below is PR #115's post-20261208020000 body (the
--     current production body once #115 lands) with only the
--     specialties delta applied — the v_specialties
--     declaration, 'specialties' appended to the profile
--     SELECT, the dedupe block, and the 'specialties' entry
--     in the returned object. All eight preference keys from
--     #115 (preferred_cities, preferred_cities_custom,
--     max_travel_miles, max_travel_unit, arrangement_types,
--     hourly_rate_2_children, hourly_rate_3plus_children,
--     ideal_family) are kept, and prefer_not_to_take_on stays
--     excluded. No other logic changes. Display rule (Breada,
--     2026-12-08): specialties display AS STATED — no proof
--     gate, no endorsement gate — so, unlike certifications,
--     the RPC filters nothing; the client maps keys to labels
--     and renders "Other" entries in her own words.
--
-- The editor writes the column through the garnish-with-retry
-- upsert (the pattern every Dec 5 garnish field uses), so a
-- profile save never fails if this migration has not landed
-- yet; the facts merge on the profile page is likewise
-- additive-only if the key is absent.
--
-- PR #115 note: PR #115 (caregiver preference intake) carries
-- migration 20261208020000; this is 20261208030000 and sorts
-- after it. Both migrations DO replace
-- get_caregiver_profile_facts. An earlier draft of this
-- migration was generated from the pre-#115 (20261205090000)
-- body and would have silently erased #115's eight preference
-- keys from the RPC output had it landed second; the body
-- below is therefore regenerated from #115's
-- post-20261208020000 body with only the specialties delta
-- applied, so the two compose. MERGE ORDER: #115 first, then
-- this PR — this function body references #115's columns.

alter table public.caregiver_profiles
    add column if not exists specialties text[];

comment on column public.caregiver_profiles.specialties is
    'Caregiver-stated specialties: canonical keys from src/lib/specialties.ts plus free-text "Other" entries stored as typed. Displayed as stated — no proof or endorsement gate. Added 2026-12-08.';

-- get_caregiver_profile_facts: specialties ride the same door.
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
    -- Specialties (2026-12-08): stated experience, passed
    -- through as stored (canonical keys and free-text "Other"
    -- entries alike) — display is as-stated, with no proof or
    -- endorsement gate, so there is nothing to filter here.
    -- Deduped, first-stated order preserved.
    v_specialties text[] := '{}';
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
           ideal_family, specialties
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

    SELECT COALESCE(array_agg(x ORDER BY first_ord), '{}')
      INTO v_specialties
      FROM (SELECT x, min(ord) AS first_ord
              FROM unnest(COALESCE(v_prof.specialties, '{}'::text[])) WITH ORDINALITY AS u(x, ord)
             WHERE btrim(x) <> ''
             GROUP BY x) AS deduped;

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
        'ideal_family', v_prof.ideal_family,
        -- Specialties (2026-12-08): stated experience, deduped
        -- above in first-stated order; displayed as stated —
        -- no proof or endorsement gate.
        'specialties', COALESCE(to_jsonb(v_specialties), '[]'::jsonb)
    );
END;
$function$;
