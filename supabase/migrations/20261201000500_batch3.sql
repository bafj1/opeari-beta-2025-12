-- 20261201000500_batch3.sql
-- Batch 3 ride-along (paperwork capture, no behavior change).
--
-- Batch 2's live-schema read (pg_policies on the production project)
-- found that the LIVE "Sit participants can view sit photos" SELECT
-- policy on storage.objects includes co_parent_member_id in its
-- participant check, while the chain's original capture of that policy
-- (20261128000100_sit_photos_storage.sql) does not — a from-repo
-- rebuild at that file alone would silently narrow photo access for
-- co-parents. The policy WAS re-issued with the co-parent term by
-- 20261128000600_round3.sql, whose shipped text is the in-repo evidence
-- for the live expression; this migration re-issues it once more at
-- the head of the chain so the capture is explicit and the final
-- state does not depend on reading two files.
--
-- Uncertainty, stated plainly: the exact pg_policies dump text from
-- Batch 2's live read was not re-verified byte-for-byte here; the
-- expression below is the round-3 shipped form (cleaned to the
-- 20261128000100 file's style: bare `name` for the object column),
-- which Batch 2's report describes as the live policy. Semantically
-- it is the live policy: bucket sit-photos, participants = family,
-- caregiver, or co-parent of the sit whose id is the object's first
-- folder segment.
--
-- Idempotent: drop-if-exists, then create.

drop policy if exists "Sit participants can view sit photos" on storage.objects;

create policy "Sit participants can view sit photos"
    on storage.objects for select to authenticated
    using (
        bucket_id = 'sit-photos'
        and exists (
            select 1 from public.sits s
            where s.id::text = (storage.foldername(name))[1]
              and (s.family_member_id = auth.uid()
                   or s.caregiver_member_id = auth.uid()
                   or s.co_parent_member_id = auth.uid())
        )
    );
