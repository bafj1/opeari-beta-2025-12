-- Send-time safety minimum for an EXISTING care need (2026-12-10,
-- independent verifier round 2 on the held onboarding PR).
--
-- The form gate covers create and owner edit only. An open childcare
-- need could still be sent, resent, reposted, invited on, or widened
-- to the community after the allergy answer or the parent phone was
-- cleared, and legacy needs never met the form gate at all. The
-- client choke point (src/lib/careRequests.ts) now asks here first.
--
-- Why a function and not client reads: a co-parent with edit/full
-- access may send the owner's need, but RLS rightly keeps the owner's
-- phone (members_select_own) and children (kids_select_own, plus
-- household/booking readers) out of their hands. This returns a
-- STATUS word only -- never a name, a phone, or which field is
-- missing -- and only to the owner or that need's edit/full co-parent.
--
-- Needs store a children display line, not child ids, so the minimum
-- is profile-wide: at least one child, every child on the owner's
-- profile named and aged with an explicit allergy answer (a listed
-- allergy or note, or kids.allergies_answered_at from
-- 20261210050000), plus a 10-digit parent mobile phone (+1 autofill
-- tolerated). Mirrors safetyGaps in src/lib/onboardingModel.ts; keep
-- the two in step. Concierge kinds (doula, overnight newborn, pet
-- care) are exempt; a missing service_type reads childcare, as in
-- src/lib/serviceKinds.ts.
--
-- This is a client-called check, not a write fence: direct RLS
-- inserts/updates still bypass the minimum, as flagged in the PR.
-- Apply 20261210050000 first, then this, before the app deploy.

create or replace function public.care_need_safety_status(p_need_id uuid)
returns text
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  need_row record;
  digits text;
begin
  if me is null then
    return 'not_allowed';
  end if;

  select member_id, co_parent_member_id, co_parent_access, service_type
    into need_row
    from public.care_needs
   where id = p_need_id;
  if not found then
    return 'not_found';
  end if;

  if me <> need_row.member_id
     and not (need_row.co_parent_member_id is not null
              and me = need_row.co_parent_member_id
              and need_row.co_parent_access in ('edit', 'full')) then
    return 'not_allowed';
  end if;

  if coalesce(need_row.service_type, '') <> ''
     and need_row.service_type not in ('childcare', 'babysitting', 'nanny', 'live_in_nanny') then
    return 'exempt';
  end if;

  select regexp_replace(coalesce(phone, ''), '\D', '', 'g')
    into digits
    from public.members
   where id = need_row.member_id;
  digits := coalesce(digits, '');
  if length(digits) = 11 and left(digits, 1) = '1' then
    digits := substr(digits, 2);
  end if;
  if length(digits) <> 10 then
    return 'missing';
  end if;

  if not exists (select 1 from public.kids where user_id = need_row.member_id) then
    return 'missing';
  end if;

  if exists (
    select 1
      from public.kids k
     where k.user_id = need_row.member_id
       and (
         coalesce(nullif(btrim(k.first_name), ''), nullif(btrim(k.name), '')) is null
         or (coalesce(k.birth_year, 0) = 0 and k.birthday is null)
         or (
           k.allergies_answered_at is null
           and btrim(coalesce(k.allergy_notes, '')) = ''
           and not exists (
             select 1 from unnest(coalesce(k.allergies, '{}'::text[])) as a(v)
              where a.v <> ''
           )
         )
       )
  ) then
    return 'missing';
  end if;

  return 'ready';
end;
$function$;

revoke execute on function public.care_need_safety_status(uuid) from public, anon;
grant execute on function public.care_need_safety_status(uuid) to authenticated;

comment on function public.care_need_safety_status(uuid) is
  'Status only (ready/missing/exempt/not_found/not_allowed) for the send-time safety minimum on an existing care need. Owner or edit/full co-parent only; never returns a child, phone, or missing-field detail.';
