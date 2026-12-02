-- ============================================================================
-- Build #3 (2026-12-01): rates, simplified + remembered
-- ============================================================================
-- The incorporation plan's Build #3, replacing chunk 2's rate modes
-- with the simplified model:
--   * A direct send to a specific sitter carries NO rate UI and no
--     rate on the need — her profile rate is the term (the client
--     stamps rate_mode 'sitter', as it already did for rated
--     sitters; Build #3 extends that to every direct send).
--   * An open post carries ONE optional budget plus "caregivers may
--     propose" (the stored shape stays hourly_rate + rate_mode:
--     'open' = proposals welcome, 'budget' = take-it-or-leave-it).
--   * The agreed rate is REMEMBERED — stamped onto the booking
--     itself at acceptance (§1), so the session, the care page, the
--     cancellation math and the end-of-care record all read the
--     booking's own number, never the sitter's current profile
--     (which she may change the next day).
--   * A family's confirm/decline of a proposed rate becomes ONE
--     atomic statement (§3) — the delta audit's FE-H2 found the
--     client-side two-step confirm non-atomic and swallowing its
--     own error, able to tell a caregiver "confirmed" while the
--     need kept no rate.
--   * G-G rides along client-side only: the sitter's own rate-basis
--     picker writes caregiver_profiles.rate_basis_children (the
--     column is live since the 2026-11-30 pilot) — no schema change
--     for it here.
--
-- FILE ONLY in this build — applied at ship time. The client changes
-- in the same bundle fail soft until it lands: the accept path
-- retries its booking insert without the agreed-rate fields if the
-- insert errors, and the proposal confirm falls back to the legacy
-- two-step writes (now with BOTH steps' errors checked) only when
-- the RPC itself is missing (PGRST202).
--
-- Ship manifest position: NINTH of the Dec-1 package, after
--   1. 20261130000300_chunk2.sql
--   2. 20261201000000_wave1_fix_first.sql
--   3. 20261201000100_wave2_cancel_urgent_contacts.sql
--   4. 20261201000200_password_reset_requests.sql
--   5. 20261201000300_batch1.sql
--   6. 20261201000400_batch2.sql
--   7. 20261201000500_batch3.sql
--   8. 20261201000600_build1.sql
--   9. 20261201000700_build3.sql  (this file)
--
-- Out-of-band config: NONE. No new private_config keys, no new
-- Netlify env vars — this build is columns, backfills and one RPC.
--
-- Sections:
--   1. sits.agreed_rate / agreed_rate_basis_children /
--      agreed_overnight_rate — the booking's own money facts.
--   2. Backfills from provably-safe sources only.
--   3. respond_to_rate_proposal() — the atomic confirm/decline.
-- ============================================================================

-- ── 1. The booking remembers its rate ─────────────────────────────
-- agreed_rate: the hourly rate the two sides actually agreed to,
-- stamped by the accept path (respondToCareRequest) at the moment
-- the sits row is created — from the need when the need carries the
-- agreed number (a budget the sitter accepted, or her confirmed
-- proposal, which the confirm writes onto the need), else from the
-- sitter's own profile rate. NULL on legacy rows: the care page
-- keeps its labelled fallbacks for those, exactly as before.
alter table public.sits
  add column if not exists agreed_rate numeric;

alter table public.sits
  drop constraint if exists sits_agreed_rate_check;
alter table public.sits
  add constraint sits_agreed_rate_check
  check (agreed_rate is null or agreed_rate > 0);

comment on column public.sits.agreed_rate is
  'The hourly rate agreed for THIS booking, stamped at acceptance (Build #3). The care page, cancellation math and session record read this — never the sitter''s current profile rate. NULL on bookings made before the stamp existed.';

-- agreed_rate_basis_children: the basis the SITTER stated for her
-- rate, copied from caregiver_profiles.rate_basis_children at
-- acceptance when the agreed rate is her own (her profile rate, or
-- her confirmed proposal). Deliberately NULL when the agreed rate
-- came from a family's budget: a basis is the sitter''s statement
-- about her rate, and a budget carries none. NULL renders no
-- annotation — the rate is never annotated with an assumed basis
-- (the rate-basis pilot''s rule).
alter table public.sits
  add column if not exists agreed_rate_basis_children smallint;

alter table public.sits
  drop constraint if exists sits_agreed_rate_basis_children_check;
alter table public.sits
  add constraint sits_agreed_rate_basis_children_check
  check (agreed_rate_basis_children is null
         or agreed_rate_basis_children between 1 and 12);

comment on column public.sits.agreed_rate_basis_children is
  'How many children the booking''s agreed rate covers, as stated by the sitter for her own rate (Build #3). NULL = not stated, or the rate came from a family budget; renders no annotation.';

-- agreed_overnight_rate: the per-night overnight fee agreed for
-- this booking, copied from the need at acceptance — the same
-- class of money fact as the hourly rate, frozen on the booking so
-- a later edit to the need cannot rewrite a finished session''s
-- terms.
alter table public.sits
  add column if not exists agreed_overnight_rate numeric;

alter table public.sits
  drop constraint if exists sits_agreed_overnight_rate_check;
alter table public.sits
  add constraint sits_agreed_overnight_rate_check
  check (agreed_overnight_rate is null or agreed_overnight_rate > 0);

comment on column public.sits.agreed_overnight_rate is
  'The flat overnight fee agreed for THIS booking, stamped at acceptance from the need (Build #3). NULL when the booking has no overnight stay.';

-- ── 2. Backfills — provably-safe sources only ─────────────────────
-- (a) Bookings whose need carries the agreed number. A non-null
-- care_needs.hourly_rate under a booking is either the budget the
-- sitter accepted or her confirmed proposal (the confirm writes it
-- onto the need) — in both cases it IS the rate the booking was
-- made at, and it is the only rate fact the data holds for these
-- rows. Monthly-basis nanny rates are excluded: a monthly figure
-- is not an hourly agreed rate and must never be stamped as one.
-- The basis is NOT backfilled: it is the sitter's statement about
-- her own rate, and these rows' rates came through the need.
update public.sits s
   set agreed_rate = n.hourly_rate
  from public.care_needs n
 where s.care_need_id = n.id
   and s.agreed_rate is null
   and n.hourly_rate is not null
   and coalesce(n.rate_basis, 'hourly') <> 'monthly';

-- (b) The overnight fee, from the same needs.
update public.sits s
   set agreed_overnight_rate = n.overnight_rate
  from public.care_needs n
 where s.care_need_id = n.id
   and s.agreed_overnight_rate is null
   and n.overnight is true
   and n.overnight_rate is not null;

-- (c) Booking #1 — the first real booking (Khamarie Shepherd caring
-- for Kit, Sat Nov 29, 2026, 12:30–5:00 PM, completed). It was a
-- direct send, so its need carries no rate, and the agreed $30/hr —
-- the founder's own stated fact, the rate she and the sitter
-- settled — was recorded NOWHERE in the data (the gap this build
-- exists to close). The row is identified with certainty by the
-- two member ids, the date, the start time and its completed
-- status; the predicates match that one booking or nothing (on
-- staging, or any database without that booking, this is a no-op).
-- The basis stays NULL: the sitter never stated one, and a basis
-- is never invented. Flagged for the founder's veto in the build
-- report; verify the row count (0 or 1) at the staging rehearsal.
update public.sits
   set agreed_rate = 30
 where caregiver_member_id = 'c1d0d4e0-d851-4e47-acfc-a9d8b5e56239'
   and family_member_id = '3467c628-ba75-4748-9579-fe20b1dc63c7'
   and sit_date = '2026-11-29'
   and start_time = '12:30:00'
   and status = 'completed'
   and agreed_rate is null;

-- ── 3. respond_to_rate_proposal — one atomic confirm/decline ─────
-- The family's answer to a caregiver's proposed rate (chunk 2's
-- one-step flow, kept): confirming sets the rate on the need
-- (rate_mode 'budget' — the open-proposal chapter of that need is
-- closed) and retires every other pending proposal on the need
-- (they were proposals for a rate that is now settled; the
-- proposers' own rows read 'declined' with a responded_at, never
-- left pending forever). Declining touches only the one proposal.
-- All of it happens in this one function or none of it does — the
-- FE-H2 failure (caregiver told "confirmed", need left rateless)
-- is not reachable through here.
--
-- SECURITY DEFINER: the writes cross two tables whose policies the
-- caller only partly satisfies (the family may update proposals on
-- her needs and her needs themselves, but retiring OTHER caregivers'
-- proposals is not hers to write directly). Ownership is therefore
-- checked explicitly inside: the caller must own the proposal's
-- need. Returns the proposal's rate either way, so the caller can
-- word its notification from the value the database settled.
create or replace function public.respond_to_rate_proposal(
  p_proposal_id uuid,
  p_confirm boolean
)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_proposal public.care_need_rate_proposals%rowtype;
  v_need_owner uuid;
  v_need_status text;
  v_need_active boolean;
begin
  select * into v_proposal
    from public.care_need_rate_proposals
   where id = p_proposal_id;

  if v_proposal.id is null then
    raise exception 'That rate proposal could not be found.';
  end if;

  select member_id, status, is_active
    into v_need_owner, v_need_status, v_need_active
    from public.care_needs
   where id = v_proposal.care_need_id;

  if v_need_owner is null or v_need_owner <> auth.uid() then
    raise exception 'Only the family who posted this request can answer a proposed rate.';
  end if;

  if v_proposal.status <> 'pending' then
    raise exception 'That proposal has already been answered.';
  end if;

  if p_confirm then
    if v_need_status <> 'open' or v_need_active is false then
      raise exception 'This request is no longer open, so its rate can no longer be confirmed.';
    end if;

    update public.care_need_rate_proposals
       set status = 'confirmed', responded_at = now()
     where id = p_proposal_id;

    update public.care_needs
       set hourly_rate = v_proposal.rate, rate_mode = 'budget'
     where id = v_proposal.care_need_id;

    update public.care_need_rate_proposals
       set status = 'declined', responded_at = now()
     where care_need_id = v_proposal.care_need_id
       and status = 'pending'
       and id <> p_proposal_id;
  else
    update public.care_need_rate_proposals
       set status = 'declined', responded_at = now()
     where id = p_proposal_id;
  end if;

  return v_proposal.rate;
end;
$$;

grant execute on function public.respond_to_rate_proposal(uuid, boolean) to authenticated;
