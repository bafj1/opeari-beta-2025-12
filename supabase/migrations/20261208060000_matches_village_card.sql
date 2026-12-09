-- ════════════════════════════════════════════════════════════
-- 20261208060000 — Matches: the Village Card connection path
-- (2026-12-08)
--
-- The member Matches tab is rebuilt to Direction C, "The
-- Village Card" (Breada's pick from the card design
-- exploration): the connection between the two people is the
-- card's hero, drawn as a path — You → the person who connects
-- you → them. That needs one data element the 20261208050000
-- payload did not carry: WHO connects the pair.
--
-- Composition statement: this migration replaces exactly one
-- function, get_my_introductions(). Its body is generated
-- from the LATEST version — the one defined in
-- 20261208050000_matches_admin.sql — and changes it in exactly
-- two ways:
--   1. a connector resolution block inside the per-card loop
--      (below), and
--   2. a 'connector' key on each returned card:
--        { kind, display_name }
--      kind is one of:
--        'mutual'           — a member with an accepted
--                             connection to BOTH parties is
--                             the middle of the path;
--        'referrer'         — the caregiver's referrer is the
--                             middle of the path (family seat:
--                             the person who referred this
--                             caregiver to Opeari; caregiver
--                             seat: the person who referred
--                             YOU and knows this family);
--        'referred_other'   — the caller referred the other
--                             party (the path runs through
--                             Opeari; the caption says so);
--        'referred_by_other'— the other party referred the
--                             caller (same, mirrored);
--        'opeari'           — no member connector on file;
--                             the path is You → Opeari → them.
--      display_name is the connector's name masked to first
--      name + last initial, like every pre-connection name,
--      and is NULL whenever the middle of the path is Opeari.
-- Everything else — name masking, the test-account rule (which
-- is applied to the connector as well), the distance band,
-- the photo rule — is byte-for-byte the 20261208050000 logic.
-- No other function is created or replaced, no table changes,
-- and the version sorts after 20261208050000 in the sequence
-- …040000 (#119) → …050000 (#117) → …060000 (this one).
-- ════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION public.get_my_introductions()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_caller uuid := auth.uid();
    v_caller_is_test boolean := false;
    v_out jsonb := '[]'::jsonb;
    v_row record;
    v_other record;
    v_prof record;
    v_display_name text;
    v_age_groups text[] := '{}';
    v_arrangements text[] := '{}';
    v_connector_kind text;
    v_connector_name text;
    v_conn_first text;
    v_conn_last text;
    v_referrer_id uuid;
BEGIN
    IF v_caller IS NULL THEN
        RETURN '[]'::jsonb;
    END IF;

    SELECT COALESCE(is_test, false) INTO v_caller_is_test
      FROM public.members WHERE id = v_caller;
    IF NOT FOUND THEN
        RETURN '[]'::jsonb;
    END IF;

    FOR v_row IN
        SELECT * FROM public.introductions
         WHERE (caregiver_member_id = v_caller OR family_member_id = v_caller)
           AND status <> 'withdrawn'
         ORDER BY created_at DESC
    LOOP
        SELECT id, first_name, last_name, role, neighborhood, zip_code,
               avatar_url, privacy_show_full_name, COALESCE(is_test, false) AS is_test
          INTO v_other
          FROM public.members
         WHERE id = CASE WHEN v_row.caregiver_member_id = v_caller
                         THEN v_row.family_member_id
                         ELSE v_row.caregiver_member_id END;
        IF NOT FOUND THEN
            CONTINUE;
        END IF;

        -- The members_preview rule for test accounts, unchanged:
        -- a test member's card is visible only to test accounts.
        IF v_other.is_test AND NOT v_caller_is_test THEN
            CONTINUE;
        END IF;

        -- Names: first name + last initial until connected. A
        -- connected pair sees the full name only when the other
        -- member's own privacy setting allows it.
        IF v_row.status = 'connected' AND COALESCE(v_other.privacy_show_full_name, true) THEN
            v_display_name := btrim(v_other.first_name || ' ' || COALESCE(v_other.last_name, ''));
        ELSE
            v_display_name := v_other.first_name
                || CASE WHEN COALESCE(v_other.last_name, '') <> ''
                        THEN ' ' || left(v_other.last_name, 1) || '.'
                        ELSE '' END;
        END IF;

        -- ── The connection path (Village Card, 20261208060000) ──
        -- Who connects the caller to the other party. A mutual
        -- accepted connection wins; then the caregiver's
        -- referrer, but only where that person genuinely links
        -- THIS pair; otherwise the middle of the path is
        -- Opeari herself. The connector is held to the same
        -- test-account rule as the other party.
        v_connector_kind := 'opeari';
        v_connector_name := NULL;
        v_conn_first := NULL;
        v_conn_last := NULL;
        v_referrer_id := NULL;

        SELECT m.first_name, m.last_name
          INTO v_conn_first, v_conn_last
          FROM public.members m
         WHERE m.id <> v_caller
           AND m.id <> v_other.id
           AND (NOT COALESCE(m.is_test, false) OR v_caller_is_test)
           AND EXISTS (SELECT 1 FROM public.connections c
                        WHERE c.status = 'accepted'
                          AND ((c.requester_id = v_caller AND c.recipient_id = m.id)
                            OR (c.recipient_id = v_caller AND c.requester_id = m.id)))
           AND EXISTS (SELECT 1 FROM public.connections c
                        WHERE c.status = 'accepted'
                          AND ((c.requester_id = v_other.id AND c.recipient_id = m.id)
                            OR (c.recipient_id = v_other.id AND c.requester_id = m.id)))
         ORDER BY m.first_name, m.last_name
         LIMIT 1;
        IF FOUND THEN
            v_connector_kind := 'mutual';
            v_connector_name := v_conn_first
                || CASE WHEN COALESCE(v_conn_last, '') <> ''
                        THEN ' ' || left(v_conn_last, 1) || '.'
                        ELSE '' END;
        ELSE
            SELECT cr.referrer_id, rm.first_name, rm.last_name
              INTO v_referrer_id, v_conn_first, v_conn_last
              FROM public.caregiver_referrals cr
              JOIN public.members rm ON rm.id = cr.referrer_id
             WHERE cr.caregiver_id = v_row.caregiver_member_id
               AND cr.referrer_id <> cr.caregiver_id
               AND (NOT COALESCE(rm.is_test, false) OR v_caller_is_test)
             ORDER BY cr.created_at ASC
             LIMIT 1;
            IF v_referrer_id IS NOT NULL THEN
                IF v_referrer_id = v_caller THEN
                    -- The caller referred the other party.
                    v_connector_kind := 'referred_other';
                ELSIF v_referrer_id = v_row.family_member_id
                      AND v_caller = v_row.caregiver_member_id THEN
                    -- The family on the other side referred
                    -- the caller (the caregiver).
                    v_connector_kind := 'referred_by_other';
                ELSIF v_caller = v_row.family_member_id THEN
                    -- Family seat: the caregiver's referrer is
                    -- the trust signal in the middle.
                    v_connector_kind := 'referrer';
                    v_connector_name := v_conn_first
                        || CASE WHEN COALESCE(v_conn_last, '') <> ''
                                THEN ' ' || left(v_conn_last, 1) || '.'
                                ELSE '' END;
                ELSIF v_caller = v_row.caregiver_member_id
                      AND EXISTS (SELECT 1 FROM public.connections c
                                   WHERE c.status = 'accepted'
                                     AND ((c.requester_id = v_referrer_id AND c.recipient_id = v_row.family_member_id)
                                       OR (c.recipient_id = v_referrer_id AND c.requester_id = v_row.family_member_id))) THEN
                    -- Caregiver seat: your referrer, who also
                    -- knows this family.
                    v_connector_kind := 'referrer';
                    v_connector_name := v_conn_first
                        || CASE WHEN COALESCE(v_conn_last, '') <> ''
                                THEN ' ' || left(v_conn_last, 1) || '.'
                                ELSE '' END;
                END IF;
            END IF;
        END IF;

        IF v_other.role IN ('caregiver', 'both') AND v_row.caregiver_member_id = v_other.id THEN
            SELECT age_groups, arrangement_types INTO v_prof
              FROM public.caregiver_profiles WHERE user_id = v_other.id;
            v_age_groups := COALESCE(v_prof.age_groups, '{}');
            v_arrangements := COALESCE(v_prof.arrangement_types, '{}');
        ELSE
            v_age_groups := public.kid_age_groups(v_other.id);
            v_arrangements := '{}';
        END IF;

        v_out := v_out || jsonb_build_array(jsonb_build_object(
            'id', v_row.id,
            'status', v_row.status,
            'why_note', v_row.why_note,
            'created_at', v_row.created_at,
            'connected_at', v_row.connected_at,
            'my_role', CASE WHEN v_row.caregiver_member_id = v_caller THEN 'caregiver' ELSE 'family' END,
            'connector', jsonb_build_object(
                'kind', v_connector_kind,
                'display_name', v_connector_name
            ),
            'other', jsonb_build_object(
                'member_id', v_other.id,
                'display_name', v_display_name,
                'neighborhood', v_other.neighborhood,
                'zip_code', public.member_zip(v_other.id),
                -- A photo rides only for the caregiver side of a
                -- pair, matching how caregiver photos already
                -- appear on Explore and profile surfaces. Family
                -- cards carry no photo in Layer 1.
                'avatar_url', CASE WHEN v_row.caregiver_member_id = v_other.id
                                   THEN v_other.avatar_url ELSE NULL END,
                'distance_band', public.distance_band(
                    public.member_distance_miles(v_caller, v_other.id)),
                'age_groups', to_jsonb(v_age_groups),
                'arrangement_types', to_jsonb(v_arrangements)
            )
        ));
    END LOOP;

    RETURN v_out;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.get_my_introductions() TO authenticated;
