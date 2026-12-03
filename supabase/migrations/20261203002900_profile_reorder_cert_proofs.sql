-- ════════════════════════════════════════════════════════════════
-- 20261203002900 — Caregiver profile reorder + certification proof
-- (2026-12-03)
--
-- Breada's mom-lens walk of a caregiver profile (2026-12-03): the
-- page led with connection stats while the facts a parent decides
-- on — availability, bio, services and rate, referrals and
-- endorsements, certifications — sat below or never rendered. This
-- migration is the data layer for the reorder in MemberProfile:
--
-- §1  members_preview: restore the profile fields the preview tier
--     was designed around. The Dec-2 tightening cut the view to
--     eight columns (id, first_name, role, neighborhood,
--     avatar_url, last_initial, is_test, privacy_show_location) —
--     but MemberProfile's preview select still names bio,
--     care_types, availability_days, availability_blocks,
--     schedule_flexible, languages, situation and timeline, so a
--     signed-in non-connection opening any member profile gets a
--     PostgREST error and the page renders "Family not found".
--     (Proven against production and staging before this build:
--     SELECT of the page's column list from members_preview fails
--     with 42703.) The eight tightened columns keep their exact
--     names, types and positions, and the row rule is UNCHANGED —
--     signed-in callers, search opt-ins, and the test-account
--     invisibility rule all stand. No social columns, no zip_code
--     (the neighborhood line is the settled preview location),
--     no children fields (connection-only since build #22).
--
-- §2  caregiver_certification_documents: one row per certification
--     a caregiver has backed with a proof document. The row is
--     owner-only at the data layer; the only fact that ever leaves
--     it is "a document exists for this cert key", and that leaves
--     only through the §5 RPC — never the storage path.
--
-- §3  Private bucket `certification-documents` (the sit-photos
--     pattern): not public, 10 MB limit, document/image types.
--     Objects live at {user_id}/{cert_key}/{filename} and every
--     policy is scoped to the owner's own folder. No public or
--     shared read exists — a proof document is never linked from
--     any profile; only the words "proof on file" are shown.
--
-- §4  Deleting a documents row queues its storage object into
--     storage_purge_queue (the account purge's mechanism), so a
--     removed proof and a purged account both take the file with
--     them. The documents row itself cascades from members.
--
-- §5  get_caregiver_profile_facts(uuid): the one door for a
--     caregiver's professional facts. caregiver_profiles is
--     own-row-only under RLS, so the profile page's direct reads
--     silently return nothing for every other viewer — the rate,
--     experience and certifications a parent is deciding on never
--     rendered on anyone else's screen. This security-definer RPC
--     returns the facts under the members_preview row rule
--     (signed-in caller; test targets stay invisible to real
--     members), and it returns stated certifications FILTERED to
--     the ones with proof on file: an undocumented certification
--     is not displayed, so its name does not travel either. The
--     stated/proven counts ride along for the owner's Profile
--     Strength checklist.
--
-- GRANT / POLICY CHANGES IN THIS FILE (explicit, for the weekly
-- grant-diff probe):
--   · VIEW public.members_preview: CREATE OR REPLACE, eight
--     columns appended after the existing eight; grants unchanged.
--   · TABLE public.caregiver_certification_documents (new):
--     REVOKE ALL from anon, PUBLIC, authenticated, service_role;
--     GRANT SELECT, INSERT, UPDATE, DELETE to authenticated
--     (RLS scopes every row to its owner); GRANT ALL to
--     service_role. RLS enabled; one policy (owner, ALL).
--   · BUCKET certification-documents (new, private) + four
--     storage.objects policies, owner-folder only.
--   · FUNCTION queue_certification_document_purge() (trigger):
--     REVOKE EXECUTE from PUBLIC, anon, authenticated.
--   · FUNCTION get_caregiver_profile_facts(uuid): REVOKE EXECUTE
--     from PUBLIC, anon; GRANT EXECUTE to authenticated,
--     service_role.
-- ════════════════════════════════════════════════════════════════

-- ── §1 ── members_preview: restore the profile fields ──────────
-- CREATE OR REPLACE VIEW keeps the existing columns in place and
-- appends the restored ones after them. The WHERE clause is the
-- live rule, verbatim: a signed-in caller (or a member who opted
-- into search), with test accounts visible only to themselves and
-- to other test accounts.
CREATE OR REPLACE VIEW public.members_preview AS
 SELECT id,
    first_name,
    role,
    neighborhood,
    avatar_url,
    "left"(last_name, 1) AS last_initial,
    is_test,
    privacy_show_location,
    bio,
    care_types,
    availability_days,
    availability_blocks,
    schedule_flexible,
    languages,
    situation,
    timeline
   FROM members m
  WHERE (((auth.uid() IS NOT NULL) OR COALESCE(privacy_appear_in_search, false)) AND ((NOT COALESCE(is_test, false)) OR (id = auth.uid()) OR (EXISTS ( SELECT 1
           FROM members me
          WHERE ((me.id = auth.uid()) AND COALESCE(me.is_test, false))))));

-- ── §2 ── Certification proof documents (owner-only rows) ──────
CREATE TABLE IF NOT EXISTS public.caregiver_certification_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
    cert_key text NOT NULL,
    storage_path text NOT NULL,
    file_name text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, cert_key)
);

ALTER TABLE public.caregiver_certification_documents ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.caregiver_certification_documents FROM anon, PUBLIC, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.caregiver_certification_documents TO authenticated;
GRANT ALL ON public.caregiver_certification_documents TO service_role;

DROP POLICY IF EXISTS "Certification documents are owner-only" ON public.caregiver_certification_documents;
CREATE POLICY "Certification documents are owner-only"
    ON public.caregiver_certification_documents FOR ALL TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

-- ── §3 ── Private bucket for the proof files themselves ────────
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'certification-documents',
    'certification-documents',
    false,
    10485760,
    ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Certification document owners can view their files" ON storage.objects;
CREATE POLICY "Certification document owners can view their files"
    ON storage.objects FOR SELECT TO authenticated
    USING (
        bucket_id = 'certification-documents'
        AND (storage.foldername(name))[1] = (auth.uid())::text
    );

DROP POLICY IF EXISTS "Certification document owners can upload their files" ON storage.objects;
CREATE POLICY "Certification document owners can upload their files"
    ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'certification-documents'
        AND (storage.foldername(name))[1] = (auth.uid())::text
    );

DROP POLICY IF EXISTS "Certification document owners can update their files" ON storage.objects;
CREATE POLICY "Certification document owners can update their files"
    ON storage.objects FOR UPDATE TO authenticated
    USING (
        bucket_id = 'certification-documents'
        AND (storage.foldername(name))[1] = (auth.uid())::text
    );

DROP POLICY IF EXISTS "Certification document owners can delete their files" ON storage.objects;
CREATE POLICY "Certification document owners can delete their files"
    ON storage.objects FOR DELETE TO authenticated
    USING (
        bucket_id = 'certification-documents'
        AND (storage.foldername(name))[1] = (auth.uid())::text
    );

-- ── §4 ── A removed proof takes its file with it ───────────────
CREATE OR REPLACE FUNCTION public.queue_certification_document_purge()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
    INSERT INTO public.storage_purge_queue (bucket_id, object_name, member_id)
    VALUES ('certification-documents', OLD.storage_path, OLD.user_id);
    RETURN OLD;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.queue_certification_document_purge() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS caregiver_certification_documents_purge ON public.caregiver_certification_documents;
CREATE TRIGGER caregiver_certification_documents_purge
    BEFORE DELETE ON public.caregiver_certification_documents
    FOR EACH ROW EXECUTE FUNCTION public.queue_certification_document_purge();

-- ── §5 ── The one door for caregiver professional facts ────────
-- The cert-key normalizer, shared by the counts and the filter:
-- a stated certification (a plain string, or a { name } object
-- from onboarding) keys as its name lowercased with every run of
-- non-alphanumerics folded to one underscore — the same key the
-- client computes when it files a proof document.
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
           languages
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
        'proven_cert_count', v_proven_count
    );
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.get_caregiver_profile_facts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_caregiver_profile_facts(uuid) TO authenticated, service_role;
