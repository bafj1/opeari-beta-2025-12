-- 20261211040000 — Introductions, pilot cohort (2026-12-11, held)
-- Monty plan approved by Breada 2026-12-11: email-first qualification
-- elsewhere; the actual introduction happens privately in Opeari after
-- review + mutual permission. Member-facing name: Introductions.
-- NO matching engine, discovery, scores, payments, or global flag flip:
-- member_matches stays untouched/false. Access is per-member via
-- introduction_pilot_members, enforced in the RPCs below (caller AND
-- the other party must both be in the pilot), not just in the UI.
--
-- ORDER / COMPOSITION: additive only. Sorts after PR #148's
-- 20261211030000_introductions_no_zip.sql and PR #151's
-- 20261211010000_caregiver_temp_availability.sql; it does NOT replace
-- get_my_introductions() (which #148 owns) — new functions only
-- (get_my_introductions_v2, respond_to_introduction,
-- my_introductions_access), so #148/#141/#151 can land in any order
-- around it. The only constraint change widens introductions.status.
-- Apply before/with the app deploy; app reads fail closed if missing.
--
-- STAGED REVEAL (enforced here, mirrored in docs/introductions.md):
--   pre-interest : first name + last initial, chosen neighborhood
--                  label only if their privacy setting allows,
--                  distance BAND, profile/recommendations/rate/
--                  minimum/why. Never email, phone, address, exact
--                  ZIP, coordinates, or child names (age groups only).
--   one side yes : nothing changes for the other side (no pressure,
--                  no "they already said yes", no notification).
--   decline      : the card closes generically for both sides; who
--                  declined is never returned to a member. Operator
--                  sees the true state.
--   mutual yes   : an accepted connection is created by THIS consent
--                  (no second cold connection request), full name per
--                  the other member's privacy setting. Contact/address
--                  still never ride this RPC — existing connected
--                  surfaces govern those. Care requests stay behind
--                  introductions_session_ready (default false) until
--                  the #141 arrival fix + incident procedure + safety
--                  readiness are done; until then the card says Opeari
--                  will help plan next steps.
-- Rate/minimum are a snapshot confirmed during qualification (there is
-- no minimum-hours profile column; who sets rates is still open, so the
-- card presents the confirmed ask, not policy). Profile hourly_rate is
-- only a fallback when no snapshot was recorded.

CREATE TABLE IF NOT EXISTS public.introduction_pilot_members (
  member_id uuid PRIMARY KEY REFERENCES public.members(id) ON DELETE CASCADE,
  cohort text NOT NULL DEFAULT 'founding-pilot',
  note text,
  added_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.introduction_pilot_members ENABLE ROW LEVEL SECURITY;
-- No policies: service role (operator functions) + SECURITY DEFINER
-- RPCs only. Members cannot enumerate the cohort.
REVOKE ALL ON public.introduction_pilot_members FROM public, anon, authenticated;
GRANT ALL ON public.introduction_pilot_members TO service_role;

ALTER TABLE public.introductions
  ADD COLUMN IF NOT EXISTS caregiver_response text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS family_response text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS caregiver_responded_at timestamptz,
  ADD COLUMN IF NOT EXISTS family_responded_at timestamptz,
  ADD COLUMN IF NOT EXISTS rate_hourly numeric,
  ADD COLUMN IF NOT EXISTS minimum_hours numeric,
  ADD COLUMN IF NOT EXISTS care_need_summary text,
  ADD COLUMN IF NOT EXISTS availability_summary text;

ALTER TABLE public.introductions DROP CONSTRAINT IF EXISTS introductions_status_check;
ALTER TABLE public.introductions ADD CONSTRAINT introductions_status_check
  CHECK (status IN ('pending','mutual','declined','connected','withdrawn'));
ALTER TABLE public.introductions DROP CONSTRAINT IF EXISTS introductions_responses_check;
ALTER TABLE public.introductions ADD CONSTRAINT introductions_responses_check
  CHECK (caregiver_response IN ('pending','interested','declined')
     AND family_response IN ('pending','interested','declined')
     AND (rate_hourly IS NULL OR rate_hourly > 0)
     AND (minimum_hours IS NULL OR minimum_hours > 0));

INSERT INTO public.feature_flags (key, enabled, note) VALUES
  ('introductions_session_ready', false,
   'Introductions care-request gate. Keep FALSE until the #141 arrival fix is live, the incident procedure exists, and safety readiness is signed off. While false, mutual introductions show a warm we-will-help-you-plan-next state and no request/session path. Activate only then: update public.feature_flags set enabled=true, updated_at=now() where key=''introductions_session_ready'';')
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.my_introductions_access()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_caller uuid := auth.uid();
BEGIN
  IF v_caller IS NULL THEN RETURN jsonb_build_object('pilot',false,'session_ready',false); END IF;
  RETURN jsonb_build_object(
    'pilot', EXISTS (SELECT 1 FROM public.introduction_pilot_members WHERE member_id=v_caller),
    'session_ready', COALESCE((SELECT enabled FROM public.feature_flags WHERE key='introductions_session_ready'),false));
END; $fn$;

CREATE OR REPLACE FUNCTION public.get_my_introductions_v2()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE
  v_caller uuid := auth.uid(); v_test boolean := false; v_cards jsonb := '[]'::jsonb;
  r record; o record; p record; v_state text; v_my text; v_name text;
  v_recs jsonb; v_ages text[]; v_kids int; v_ready boolean;
BEGIN
  v_ready := COALESCE((SELECT enabled FROM public.feature_flags WHERE key='introductions_session_ready'),false);
  IF v_caller IS NULL OR NOT EXISTS (SELECT 1 FROM public.introduction_pilot_members WHERE member_id=v_caller) THEN
    RETURN jsonb_build_object('pilot',false,'session_ready',false,'cards','[]'::jsonb);
  END IF;
  SELECT COALESCE(is_test,false) INTO v_test FROM public.members WHERE id=v_caller;
  IF NOT FOUND THEN RETURN jsonb_build_object('pilot',false,'session_ready',false,'cards','[]'::jsonb); END IF;

  FOR r IN SELECT * FROM public.introductions
            WHERE caregiver_member_id=v_caller OR family_member_id=v_caller
            ORDER BY created_at DESC LOOP
    -- Both parties must be pilot members: an operator error cannot
    -- expose a non-pilot member, and vice versa.
    IF NOT EXISTS (SELECT 1 FROM public.introduction_pilot_members
                    WHERE member_id IN (r.caregiver_member_id, r.family_member_id)
                    GROUP BY () HAVING count(*)=2) THEN CONTINUE; END IF;
    SELECT id, first_name, last_name, role, neighborhood, avatar_url, bio,
           privacy_show_full_name, privacy_show_location, COALESCE(is_test,false) AS is_test
      INTO o FROM public.members
     WHERE id = CASE WHEN r.caregiver_member_id=v_caller THEN r.family_member_id ELSE r.caregiver_member_id END;
    IF NOT FOUND OR (o.is_test AND NOT v_test) THEN CONTINUE; END IF;

    v_my := CASE WHEN r.caregiver_member_id=v_caller THEN r.caregiver_response ELSE r.family_response END;
    v_state := CASE
      WHEN r.status IN ('declined','withdrawn') THEN 'closed'
      WHEN r.status IN ('mutual','connected') THEN 'mutual'
      WHEN v_my='interested' THEN 'waiting'
      ELSE 'pending' END;

    IF v_state='closed' THEN
      -- Generic close: no name, no profile, no hint who declined.
      v_cards := v_cards || jsonb_build_array(jsonb_build_object(
        'id',r.id,'state','closed',
        'my_role',CASE WHEN r.caregiver_member_id=v_caller THEN 'caregiver' ELSE 'family' END));
      CONTINUE;
    END IF;

    v_name := CASE WHEN v_state='mutual' AND COALESCE(o.privacy_show_full_name,true)
      THEN btrim(o.first_name||' '||COALESCE(o.last_name,''))
      ELSE o.first_name || CASE WHEN COALESCE(o.last_name,'')<>'' THEN ' '||left(o.last_name,1)||'.' ELSE '' END END;

    SELECT years_experience, bio, hourly_rate, age_groups, arrangement_types, languages
      INTO p FROM public.caregiver_profiles WHERE user_id=o.id;

    -- Children as age groups + count only (birthday or birth year/month).
    SELECT count(*), COALESCE(array_agg(DISTINCT g) FILTER (WHERE g IS NOT NULL),'{}')
      INTO v_kids, v_ages FROM (
        SELECT CASE WHEN y IS NULL THEN NULL WHEN y<1 THEN 'infant' WHEN y<3 THEN 'toddler'
                    WHEN y<5 THEN 'preschool' WHEN y<13 THEN 'school_age' ELSE 'teen' END AS g
        FROM (SELECT date_part('year', age(current_date,
                COALESCE(k.birthday, CASE WHEN k.birth_year IS NOT NULL
                  THEN make_date(k.birth_year, COALESCE(k.birth_month,1), 1) END))) AS y
              FROM public.kids k WHERE k.user_id=o.id) s) t;

    -- Recommendations: structured referrals (caregiver) + visible
    -- endorsements honoring attribution choice. First name + initial max.
    SELECT COALESCE(jsonb_agg(x ORDER BY x->>'kind'),'[]'::jsonb) INTO v_recs FROM (
      SELECT jsonb_build_object('kind','referral',
        'name', m.first_name || CASE WHEN COALESCE(m.last_name,'')<>'' THEN ' '||left(m.last_name,1)||'.' ELSE '' END,
        'relationship', cr.relationship, 'note', cr.note) AS x
      FROM public.caregiver_referrals cr JOIN public.members m ON m.id=cr.referrer_id
      WHERE cr.caregiver_id=o.id AND (NOT COALESCE(m.is_test,false) OR v_test)
      UNION ALL
      SELECT jsonb_build_object('kind','endorsement',
        'name', CASE WHEN e.attribution_choice='anonymous' OR COALESCE(e.endorser_name,'')=''
                     THEN NULL
                     ELSE split_part(e.endorser_name,' ',1) ||
                          CASE WHEN split_part(e.endorser_name,' ',2)<>'' THEN ' '||left(split_part(e.endorser_name,' ',2),1)||'.' ELSE '' END END,
        'relationship', array_to_string(e.relationship, ', '),
        'note', COALESCE(e.text, e.note))
      FROM public.endorsements e
      WHERE e.recipient_id=o.id AND COALESCE(e.is_visible,false)
      LIMIT 3) recs;

    v_cards := v_cards || jsonb_build_array(jsonb_build_object(
      'id',r.id,'state',v_state,'my_response',v_my,
      'my_role',CASE WHEN r.caregiver_member_id=v_caller THEN 'caregiver' ELSE 'family' END,
      'why_note',r.why_note,'care_need_summary',r.care_need_summary,
      'availability_summary',r.availability_summary,
      'rate_hourly',COALESCE(r.rate_hourly, CASE WHEN p.hourly_rate ~ '^[0-9]+(\.[0-9]+)?$' THEN p.hourly_rate::numeric END),
      'minimum_hours',r.minimum_hours,'created_at',r.created_at,
      'other',jsonb_build_object(
        'member_id',o.id,'display_name',v_name,
        'neighborhood',CASE WHEN COALESCE(o.privacy_show_location,true) THEN o.neighborhood END,
        'avatar_url',CASE WHEN r.caregiver_member_id=o.id THEN o.avatar_url END,
        'distance_band',public.distance_band(public.member_distance_miles(v_caller,o.id)),
        'bio',COALESCE(NULLIF(p.bio,''),o.bio),
        'years_experience',p.years_experience,
        'age_groups',to_jsonb(COALESCE(p.age_groups,'{}')),
        'arrangement_types',to_jsonb(COALESCE(p.arrangement_types,'{}')),
        'languages',to_jsonb(COALESCE(p.languages,'{}')),
        'child_count',v_kids,'child_age_groups',to_jsonb(v_ages),
        'recommendations',v_recs)));
  END LOOP;
  RETURN jsonb_build_object('pilot',true,'session_ready',v_ready,'cards',v_cards);
END; $fn$;

CREATE OR REPLACE FUNCTION public.respond_to_introduction(p_id uuid, p_response text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $fn$
DECLARE v_caller uuid := auth.uid(); r record; v_is_cg boolean; v_my text;
BEGIN
  IF v_caller IS NULL OR p_response NOT IN ('interested','declined') THEN
    RETURN jsonb_build_object('ok',false,'error','bad_request'); END IF;
  SELECT * INTO r FROM public.introductions WHERE id=p_id FOR UPDATE;
  IF NOT FOUND OR v_caller NOT IN (r.caregiver_member_id, r.family_member_id)
     OR (SELECT count(*) FROM public.introduction_pilot_members
          WHERE member_id IN (r.caregiver_member_id, r.family_member_id)) <> 2 THEN
    RETURN jsonb_build_object('ok',false,'error','not_found'); END IF; -- same answer for strangers
  IF r.status <> 'pending' THEN RETURN jsonb_build_object('ok',false,'error','closed'); END IF;
  v_is_cg := r.caregiver_member_id = v_caller;
  v_my := CASE WHEN v_is_cg THEN r.caregiver_response ELSE r.family_response END;
  IF v_my <> 'pending' THEN RETURN jsonb_build_object('ok',true,'already',true); END IF;

  IF v_is_cg THEN r.caregiver_response := p_response; ELSE r.family_response := p_response; END IF;
  UPDATE public.introductions SET
    caregiver_response=r.caregiver_response, family_response=r.family_response,
    caregiver_responded_at=CASE WHEN v_is_cg THEN now() ELSE caregiver_responded_at END,
    family_responded_at=CASE WHEN v_is_cg THEN family_responded_at ELSE now() END,
    status=CASE WHEN p_response='declined' THEN 'declined'
                WHEN r.caregiver_response='interested' AND r.family_response='interested' THEN 'mutual'
                ELSE 'pending' END,
    connected_at=CASE WHEN r.caregiver_response='interested' AND r.family_response='interested'
                      THEN now() ELSE connected_at END,
    updated_at=now()
  WHERE id=p_id RETURNING * INTO r;

  IF r.status='mutual' THEN
    -- This mutual yes IS the consent: accepted connection, no cold re-request.
    IF EXISTS (SELECT 1 FROM public.connections WHERE
        (requester_id=r.family_member_id AND recipient_id=r.caregiver_member_id)
     OR (requester_id=r.caregiver_member_id AND recipient_id=r.family_member_id)) THEN
      UPDATE public.connections SET status='accepted', responded_at=now(), updated_at=now()
       WHERE ((requester_id=r.family_member_id AND recipient_id=r.caregiver_member_id)
           OR (requester_id=r.caregiver_member_id AND recipient_id=r.family_member_id))
         AND status<>'accepted';
    ELSE
      INSERT INTO public.connections (requester_id, recipient_id, status, responded_at)
      VALUES (r.family_member_id, r.caregiver_member_id, 'accepted', now());
    END IF;
    INSERT INTO public.notifications (user_id, type, title, body, link)
    SELECT m, 'village_update', 'You both said yes',
           'Your Opeari introduction is mutual. We will help you plan the next step together.',
           '/introductions'
    FROM unnest(ARRAY[r.caregiver_member_id, r.family_member_id]) AS m;
  END IF;
  -- One-sided yes and decline notify nobody: no pressure, no shaming.
  -- The operator sees the true state in the console and follows up by hand.
  RETURN jsonb_build_object('ok',true,'state',
    CASE WHEN r.status='mutual' THEN 'mutual' WHEN r.status='declined' THEN 'closed' ELSE 'waiting' END);
END; $fn$;

REVOKE ALL ON FUNCTION public.my_introductions_access() FROM public, anon;
REVOKE ALL ON FUNCTION public.get_my_introductions_v2() FROM public, anon;
REVOKE ALL ON FUNCTION public.respond_to_introduction(uuid,text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_introductions_access() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_introductions_v2() TO authenticated;
GRANT EXECUTE ON FUNCTION public.respond_to_introduction(uuid,text) TO authenticated;
