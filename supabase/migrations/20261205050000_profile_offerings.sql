-- ════════════════════════════════════════════════════════════
-- 20261205050000 — Profile offerings: endorsements name the care
-- they endorse (2026-12-05)
--
-- Build step 2 of the caretaker-services program (design note
-- 2026-12-05, §1 "Care I offer", approved by Breada the same
-- evening, with the scope amendment: "We need to fix that" —
-- the endorsement-per-offering gap is fixed inside this build,
-- not reported and parked).
--
-- The gap, proven before this build (evidence packet
-- profile-offerings-evidence-packet-2026-12-05.md): the profile
-- may show an offering ONLY when an endorsement FOR THAT
-- offering exists — but endorsements recorded nothing about
-- which offering they endorse. The referral conversion held
-- pending_referrals.caretaker_services in hand and dropped it
-- at the endorsement insert, writing it only to the caregiver's
-- own profile fields (a claim, not proof).
--
-- §1  endorsements.services text[] not null default '{}': the
--     kinds of care an endorsement is FOR, in the canonical
--     caretaker-services taxonomy (babysitting, nanny,
--     birth_doula, postpartum_doula, night_nurse, pet_care) —
--     the same values, type, and app-layer validation as
--     pending_referrals.caretaker_services (20261205030000).
--     Empty = unspecified. Per Breada's amendment, an
--     unspecified endorsement reads as a CHILDCARE endorsement
--     (the historical default — every endorsement written
--     before this column existed was for childcare), so no
--     existing displayed endorsement is ever retroactively
--     hidden.
--
-- §2  caregiver_profiles.due_window text: the caretaker-set
--     due-date window for doula / overnight-newborn care
--     ("March–May"), rendered on the profile as "Accepting
--     families due March–May". Doula work is booked by due
--     date, not by weekday; the day bubbles stay childcare's
--     one visual system and are untouched. Free text the
--     caretaker types, shown only when set and only when a
--     doula/overnight offering actually displays.
--
-- §3  get_caregiver_profile_facts(uuid): CREATE OR REPLACE —
--     the §5 body of 20261203002900 verbatim, plus two returned
--     facts: 'due_window' (§2) and 'offerings', the FINAL
--     display list for the profile's "Care I offer" row,
--     computed at the data layer so the rule lives in one place
--     (the get_referred_by pattern): an offering is in the list
--     iff at least one VISIBLE endorsement for this caregiver
--     names it; an unspecified endorsement contributes the
--     childcare family, refined by the caregiver's own stated
--     granularity (service_interests ∩ {babysitting, nanny})
--     and falling back to both when she never specified. The
--     caregiver's raw service_interests never leave the server
--     through this door — interests are a claim, and a claim
--     alone displays nothing; only the proof-gated result
--     travels. Row rule, grants, and every existing returned
--     fact are unchanged.
--
-- UNION BODY (added after the round-1 verifier FAIL, 2026-12-05):
-- the step-3 build (doula paperwork) rehearsed its own CREATE
-- OR REPLACE of this same function on staging — returning
-- 'service_type', 'has_doula_offering', 'doula_paperwork' —
-- and the two bodies silently clobbered each other: whichever
-- migration applied last erased the other build's facts. This
-- §3 is therefore the UNION of both extensions over the §5
-- base: every key either build returns is returned here, with
-- each build's computation verbatim. Step 3's migration must
-- carry this same union body (or apply before this one and be
-- superseded by it) — two divergent bodies for one function is
-- the defect, and it is fixed by convergence, not by ordering
-- luck. §2 also adds step 3's doula_paperwork column IF NOT
-- EXISTS, so the union body is safe on a database where step
-- 3's migration has not landed yet (plpgsql resolves the
-- column at call time; a missing column would break the facts
-- call). Step 3's own ADD COLUMN IF NOT EXISTS then no-ops.
--
-- GRANT / POLICY CHANGES IN THIS FILE (explicit, for the weekly
-- grant-diff probe):
--   · TABLE public.endorsements: one additive column (§1). No
--     grant or policy change — the column rides the table's
--     existing policies, exactly as caretaker_services rode
--     pending_referrals' in 20261205030000.
--   · TABLE public.caregiver_profiles: two additive columns
--     (§2: due_window, and step 3's doula_paperwork carried
--     IF NOT EXISTS for union-body safety — its owning build's
--     migration defines it identically). No grant or policy
--     change.
--   · FUNCTION get_caregiver_profile_facts(uuid): CREATE OR
--     REPLACE, body extended as above; EXECUTE grants
--     re-asserted verbatim (REVOKE from PUBLIC, anon; GRANT to
--     authenticated, service_role).
--
-- Rehearsed on staging (kuqiukfyenuyxkwnttcb) 2026-12-05.
-- ════════════════════════════════════════════════════════════

-- ── §1 ── Endorsements name the care they endorse ────────────
alter table public.endorsements
    add column if not exists services text[] not null default '{}';

comment on column public.endorsements.services is
    'Profile offerings (2026-12-05): the kinds of care this endorsement is FOR, in the caretaker-services taxonomy (babysitting, nanny, birth_doula, postpartum_doula, night_nurse, pet_care), validated at the app layer like pending_referrals.caretaker_services. Empty = unspecified, which reads as a childcare endorsement (the historical default). An offering displays on a caregiver profile only when a visible endorsement names it here.';

-- ── §2 ── The due-date window line ───────────────────────────
alter table public.caregiver_profiles
    add column if not exists due_window text;

comment on column public.caregiver_profiles.due_window is
    'Profile offerings (2026-12-05): the caretaker-set due-date window for doula / overnight-newborn care (free text, e.g. ''March–May''), rendered on the profile as "Accepting families due …". Shown only when set, and only when a doula/overnight offering displays (an endorsement names one).';

-- Step 3's column, carried IF NOT EXISTS so the §3 union body
-- is safe whichever build's migration lands first (see the
-- header's UNION BODY note). Identical definition to the one
-- step 3 rehearsed on staging: text[] not null default '{}'.
alter table public.caregiver_profiles
    add column if not exists doula_paperwork text[] not null default '{}';

-- ── §3 ── The one door learns the two new facts ──────────────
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
      FROM unnest(COALESCE(v_prof.doula_paperwork, '{}'::text[])) AS x
     WHERE x = ANY (ARRAY['provides_receipts', 'hsa_fsa_paperwork', 'employer_benefits', 'medi_cal_enrolled']);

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
