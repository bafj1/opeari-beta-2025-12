-- 20261128000100_sit_photos_storage.sql
-- Opeari v1 hardening pass 1: private storage for sit photos.
--
-- APPLIED to the live main project (ycrxnejxvdghseygrnve) on 2026-11-28
-- and verified afterwards: bucket `sit-photos` exists with public = false,
-- a 25 MB file size limit, image mime types only, and the three policies
-- below are present in pg_policies with these expressions.
-- (Note: this file was regenerated on 2026-11-28 from the live bucket and
-- policy definitions after the local working copy was lost in an
-- environment restart; the SQL below is the clean form of exactly what is
-- live. The apply itself predates the regeneration.)
--
-- Purely additive: one bucket insert (ON CONFLICT DO NOTHING) and three
-- storage.objects policies. No existing table, row, or policy is touched.
--
-- Object paths are {sit_id}/{filename}. Access mirrors the sits /
-- sit_updates row-level security: only the two participants of a sit can
-- see its photos, only the sit's caregiver can upload, and a photo can be
-- deleted by its uploader or by the sit's family member.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'sit-photos',
    'sit-photos',
    false,
    26214400,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']
)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY "Sit participants can view sit photos"
    ON storage.objects FOR SELECT TO authenticated
    USING (
        bucket_id = 'sit-photos'
        AND EXISTS (
            SELECT 1 FROM public.sits s
            WHERE s.id::text = (storage.foldername(name))[1]
              AND (s.family_member_id = auth.uid() OR s.caregiver_member_id = auth.uid())
        )
    );

CREATE POLICY "Caregiver can upload sit photos"
    ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (
        bucket_id = 'sit-photos'
        AND EXISTS (
            SELECT 1 FROM public.sits s
            WHERE s.id::text = (storage.foldername(name))[1]
              AND s.caregiver_member_id = auth.uid()
        )
    );

CREATE POLICY "Uploader or family can delete sit photos"
    ON storage.objects FOR DELETE TO authenticated
    USING (
        bucket_id = 'sit-photos'
        AND (
            owner = auth.uid()
            OR EXISTS (
                SELECT 1 FROM public.sits s
                WHERE s.id::text = (storage.foldername(name))[1]
                  AND s.family_member_id = auth.uid()
            )
        )
    );
