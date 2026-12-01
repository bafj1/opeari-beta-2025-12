-- ════════════════════════════════════════════════════════════════════
-- BUILD #5 — CONTACT HIDING (the Bambino model): care-day number share
-- ════════════════════════════════════════════════════════════════════
-- Phone numbers and emails are never displayed on profiles or
-- previews (members_preview and members_connected carry neither —
-- verified in Batch 1 and re-verified for this build), and in-message
-- masking is a display layer in the client (src/lib/contactMasking.ts)
-- — stored message text is never rewritten, so this migration carries
-- ONLY the care-day number share:
--
--   1. Two columns on sits: one expiry per side. A side's number is
--      revealed to the booking counterpart only while its expiry is
--      in the future. NULL = not shared (the default state).
--   2. set_sit_number_share(): the ONLY write path. sits UPDATE is
--      caregiver-only by policy ("Families never write the sit row",
--      sit core), so the family side needs this definer door; the
--      caregiver uses it too, so both sides get identical rules:
--      participant-only, confirmed/in_progress bookings only, the
--      caller's OWN side only, and sharing requires a phone number
--      on the caller's member row. Expiry = the end of the care day
--      (sit_date) in America/Los_Angeles — Opeari is a South Bay /
--      Los Angeles community and sits carry no timezone of their own.
--
-- The Wave 1 finished-booking freeze is respected: this function
-- refuses any status other than confirmed / in_progress.
--
-- Out-of-band config: none. No private_config keys, no Netlify env.
-- ════════════════════════════════════════════════════════════════════

alter table public.sits
  add column if not exists family_number_shared_until timestamptz;

alter table public.sits
  add column if not exists caregiver_number_shared_until timestamptz;

comment on column public.sits.family_number_shared_until is
  'Build #5: while this is in the future, the family side has shared their phone number with the booking caregiver for the care day. NULL = not shared.';
comment on column public.sits.caregiver_number_shared_until is
  'Build #5: while this is in the future, the caregiver has shared their phone number with the booking family for the care day. NULL = not shared.';

create or replace function public.set_sit_number_share(p_sit_id uuid, p_share boolean)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sit public.sits%rowtype;
  v_until timestamptz;
  v_phone text;
begin
  if auth.uid() is null then
    raise exception 'Unauthorized';
  end if;

  select * into v_sit from public.sits where id = p_sit_id;
  if not found then
    raise exception 'Booking not found';
  end if;

  if v_sit.status not in ('confirmed', 'in_progress') then
    raise exception 'Number sharing is only available for a confirmed booking';
  end if;

  if auth.uid() <> v_sit.family_member_id
     and auth.uid() <> v_sit.caregiver_member_id then
    raise exception 'Not a participant in this booking';
  end if;

  if p_share then
    select phone into v_phone from public.members where id = auth.uid();
    if coalesce(trim(v_phone), '') = '' then
      raise exception 'Add your phone number in Settings first';
    end if;
    -- End of the care day, household-local time.
    v_until := ((v_sit.sit_date + 1)::timestamp at time zone 'America/Los_Angeles');
  else
    v_until := null;
  end if;

  if auth.uid() = v_sit.family_member_id then
    update public.sits
       set family_number_shared_until = v_until
     where id = p_sit_id;
  else
    update public.sits
       set caregiver_number_shared_until = v_until
     where id = p_sit_id;
  end if;

  return v_until;
end;
$$;

revoke all on function public.set_sit_number_share(uuid, boolean) from public, anon;
grant execute on function public.set_sit_number_share(uuid, boolean) to authenticated;
