-- ════════════════════════════════════════════════════════════
-- 20261208050000 — Matches (Layer 1) + proximity data layer
-- (2026-12-08)
--
-- Version note: this migration was originally numbered
-- 20261208040000, but PR #119's waitlist connection step
-- already owns that version (applied to staging under it), so
-- it was renumbered to 20261208050000 on 2026-12-08 to keep the
-- sequence unambiguous: …020000 (#115) → …030000 (#116) →
-- …040000 (#119) → …050000 (this one). Content is otherwise
-- identical to the original, apart from the §1 grant cleanup
-- noted there.
--
-- Breada's direction (2026-12-08): build the Matches tab now —
-- for caregivers AND families — around the introductions she
-- makes personally, and get ahead of precise proximity without
-- ever trading safety for accuracy.
--
-- §1  introductions — the concierge introduction record. A row
--     exists only because the operator (Breada) created it from
--     the admin match console (a secret-gated Netlify function
--     writing with the service role). Members cannot create,
--     edit, or browse introductions: RLS lets a member SELECT
--     only rows where they are one of the two parties, and no
--     INSERT/UPDATE/DELETE policy exists for members at all.
--     Status vocabulary: 'pending' (introduced, not yet
--     connected), 'connected' (the pair has connected — names
--     open up per the existing privacy rules), 'withdrawn'
--     (operator withdrew it; kept for the record).
--
-- §2  member_locations_private — the proximity data layer.
--     A member may optionally give a precise location (a pin
--     drop or cross streets, geocoded once on the client). The
--     coordinates live here, in a table with RLS on and NO
--     policies: no member-facing query, RPC, or preview can
--     read it. The only readers are the SECURITY DEFINER
--     functions in §3 (which return distance BANDS, never
--     coordinates) and the service role (the admin console,
--     which scores with it internally and displays bands too).
--     Exact addresses are never stored here and are never used
--     for matching or display anywhere.
--
-- §3  Functions:
--     * member_distance_miles(a, b) — internal. Precise
--       coordinates when BOTH members have them on file;
--       otherwise the existing zip_distance_miles over
--       member_zip. No grant to members.
--     * distance_band(miles) — internal. The band vocabulary
--       every surface speaks: under_1 / under_2 / miles_2_5 /
--       miles_5_10 / over_10. Clients map keys to words; raw
--       miles never cross to a member.
--     * kid_age_groups(family_id) — internal. The family's
--       children as AGE_GROUPS values, from kids.birthday.
--     * get_my_introductions() — the member surface. Returns
--       the caller's own introductions as curated cards: the
--       other party's display name (first name + last initial
--       until connected; full name when connected and their
--       privacy setting allows), neighborhood, ZIP, distance
--       BAND, age groups, arrangement types, the operator's
--       why-note, and status. The test-account rule from
--       get_caregiver_profile_facts applies unchanged.
--     * set_my_precise_location(...) — the member writes ONLY
--       their own precise location (or clears it with
--       source 'zip'). Coordinates are validated here.
--     * get_my_location_state() — answers {has_precise,
--       source} for the caller's own row. Never coordinates.
--
-- §4  The member_matches feature flag (default OFF, the
--     discovery-pair pattern): the tab ships dark and the
--     operator flips it when the founding cohort is ready.
--     Activation statement is in the flag's note.
-- ════════════════════════════════════════════════════════════

-- §1 ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.introductions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  caregiver_member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  family_member_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'connected', 'withdrawn')),
  why_note text,
  created_by uuid REFERENCES public.members(id),
  created_via text NOT NULL DEFAULT 'admin_console',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  connected_at timestamptz,
  UNIQUE (caregiver_member_id, family_member_id)
);

ALTER TABLE public.introductions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS introductions_select_own ON public.introductions;
CREATE POLICY introductions_select_own ON public.introductions
  FOR SELECT TO authenticated
  USING (caregiver_member_id = auth.uid() OR family_member_id = auth.uid());

-- The revoke must be TOTAL before the SELECT grant: Supabase
-- default privileges hand authenticated TRUNCATE, REFERENCES
-- and TRIGGER on every new table, and a partial revoke leaves
-- those behind (red-team finding, 2026-12-08).
REVOKE ALL ON public.introductions FROM public, anon, authenticated;
GRANT SELECT ON public.introductions TO authenticated;
GRANT ALL ON public.introductions TO service_role;

-- §2 ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.member_locations_private (
  member_id uuid PRIMARY KEY REFERENCES public.members(id) ON DELETE CASCADE,
  lat double precision,
  lng double precision,
  cross_streets text,
  source text NOT NULL DEFAULT 'zip'
    CHECK (source IN ('pin', 'cross_streets', 'zip')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (lat IS NULL OR (lat >= -90 AND lat <= 90)),
  CHECK (lng IS NULL OR (lng >= -180 AND lng <= 180))
);

ALTER TABLE public.member_locations_private ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: nothing member-facing reads this
-- table. SECURITY DEFINER functions in §3 and the service role
-- are the only doors, and they never return coordinates.
REVOKE ALL ON public.member_locations_private FROM public, anon, authenticated;
GRANT ALL ON public.member_locations_private TO service_role;

-- §3 ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.member_distance_miles(p_a uuid, p_b uuid)
RETURNS double precision
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_a record;
    v_b record;
BEGIN
    IF p_a IS NULL OR p_b IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT lat, lng INTO v_a FROM public.member_locations_private WHERE member_id = p_a;
    SELECT lat, lng INTO v_b FROM public.member_locations_private WHERE member_id = p_b;

    IF v_a.lat IS NOT NULL AND v_a.lng IS NOT NULL
       AND v_b.lat IS NOT NULL AND v_b.lng IS NOT NULL THEN
        RETURN 3958.8 * acos(least(1.0, greatest(-1.0,
            cos(radians(v_a.lat)) * cos(radians(v_b.lat)) * cos(radians(v_b.lng) - radians(v_a.lng))
            + sin(radians(v_a.lat)) * sin(radians(v_b.lat)))));
    END IF;

    RETURN public.zip_distance_miles(public.member_zip(p_a), public.member_zip(p_b));
END;
$function$;

CREATE OR REPLACE FUNCTION public.distance_band(p_miles double precision)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $function$
  SELECT CASE
    WHEN p_miles IS NULL THEN NULL
    WHEN p_miles < 1 THEN 'under_1'
    WHEN p_miles < 2 THEN 'under_2'
    WHEN p_miles < 5 THEN 'miles_2_5'
    WHEN p_miles < 10 THEN 'miles_5_10'
    ELSE 'over_10'
  END;
$function$;

CREATE OR REPLACE FUNCTION public.kid_age_groups(p_family_id uuid)
RETURNS text[]
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT COALESCE(array_agg(g ORDER BY rank), '{}'::text[])
    FROM (
      SELECT DISTINCT g,
        CASE g WHEN 'infant' THEN 1 WHEN 'toddler' THEN 2 WHEN 'preschool' THEN 3
               WHEN 'school_age' THEN 4 ELSE 5 END AS rank
      FROM (
        SELECT CASE
          WHEN date_part('year', age(current_date, k.birthday)) < 1 THEN 'infant'
          WHEN date_part('year', age(current_date, k.birthday)) < 3 THEN 'toddler'
          WHEN date_part('year', age(current_date, k.birthday)) < 5 THEN 'preschool'
          WHEN date_part('year', age(current_date, k.birthday)) < 13 THEN 'school_age'
          ELSE 'teen'
        END AS g
        FROM public.kids k
        WHERE k.user_id = p_family_id AND k.birthday IS NOT NULL
      ) raw
    ) groups;
$function$;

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

CREATE OR REPLACE FUNCTION public.set_my_precise_location(
    p_lat double precision,
    p_lng double precision,
    p_source text,
    p_cross_streets text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_caller uuid := auth.uid();
BEGIN
    IF v_caller IS NULL THEN
        RETURN jsonb_build_object('ok', false, 'error', 'not_signed_in');
    END IF;
    IF p_source NOT IN ('pin', 'cross_streets', 'zip') THEN
        RETURN jsonb_build_object('ok', false, 'error', 'bad_source');
    END IF;
    IF p_source IN ('pin', 'cross_streets') AND p_lat IS NOT NULL
       AND (p_lat < -90 OR p_lat > 90 OR p_lng < -180 OR p_lng > 180) THEN
        RETURN jsonb_build_object('ok', false, 'error', 'bad_coordinates');
    END IF;

    INSERT INTO public.member_locations_private (member_id, lat, lng, cross_streets, source, updated_at)
    VALUES (
        v_caller,
        CASE WHEN p_source = 'zip' THEN NULL ELSE p_lat END,
        CASE WHEN p_source = 'zip' THEN NULL ELSE p_lng END,
        CASE WHEN p_source = 'cross_streets' THEN NULLIF(btrim(COALESCE(p_cross_streets, '')), '') ELSE NULL END,
        p_source,
        now()
    )
    ON CONFLICT (member_id) DO UPDATE
      SET lat = EXCLUDED.lat,
          lng = EXCLUDED.lng,
          cross_streets = EXCLUDED.cross_streets,
          source = EXCLUDED.source,
          updated_at = now();

    RETURN jsonb_build_object('ok', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_my_location_state()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_caller uuid := auth.uid();
    v_row record;
BEGIN
    IF v_caller IS NULL THEN
        RETURN jsonb_build_object('has_precise', false, 'source', NULL);
    END IF;
    SELECT source, lat INTO v_row
      FROM public.member_locations_private WHERE member_id = v_caller;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('has_precise', false, 'source', NULL);
    END IF;
    RETURN jsonb_build_object(
        'has_precise', v_row.lat IS NOT NULL OR v_row.source = 'cross_streets',
        'source', v_row.source
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.member_distance_miles(uuid, uuid) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.distance_band(double precision) FROM public, anon, authenticated;
REVOKE ALL ON FUNCTION public.kid_age_groups(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_introductions() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_precise_location(double precision, double precision, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_location_state() TO authenticated;

-- §4 ─────────────────────────────────────────────────────────
INSERT INTO public.feature_flags (key, enabled, note) VALUES
    ('member_matches', false,
     'Member Matches tab (/my-matches): the introductions the operator makes personally, for caregivers and families. Layer 1 — no member browsing or self-matching behind this flag. Activate: update public.feature_flags set enabled = true, updated_at = now() where key = ''member_matches'';')
ON CONFLICT (key) DO NOTHING;
