alter table public.care_needs add column if not exists cadence text;
alter table public.care_needs add column if not exists recur_count integer;
alter table public.kids add column if not exists leaving_house text;
alter table public.members add column if not exists home_terrain text;
alter table public.sits add column if not exists ended_at timestamptz;
alter table public.sits add column if not exists family_stars integer;
alter table public.sits add column if not exists family_reflection text;
alter table public.sits add column if not exists family_reflection_at timestamptz;
alter table public.sits add column if not exists caregiver_stars integer;
alter table public.sits add column if not exists caregiver_reflection text;
alter table public.sits add column if not exists caregiver_reflection_at timestamptz;
alter table public.sits add column if not exists family_confirmed_at timestamptz;
alter table public.sits add column if not exists caregiver_confirmed_at timestamptz;
alter table public.sits add column if not exists family_reminded_at timestamptz;
alter table public.sits add column if not exists caregiver_reminded_at timestamptz;
drop policy if exists "Sit participants can view sit photos" on storage.objects;
create policy "Sit participants can view sit photos" on storage.objects for select to authenticated
using ((bucket_id = 'sit-photos'::text) AND (EXISTS ( SELECT 1 FROM public.sits s WHERE (((s.id)::text = (storage.foldername(objects.name))[1]) AND ((s.family_member_id = auth.uid()) OR (s.caregiver_member_id = auth.uid()) OR (s.co_parent_member_id = auth.uid()))))));
