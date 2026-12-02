-- ============================================================================
-- Parent profile walkthrough (2026-12-01): per-session brief confirm,
-- home-awareness checklist, approved outing addresses, walkthrough state
-- ============================================================================
-- Rides on top of the whole chain through 20261201001500_fixpass.sql.
-- FILE ONLY in its build — applied at ship time, in manifest order.
--
--   §1  sits.brief_confirmed_at / brief_confirmed_by — the parent's
--       per-session "the standing brief is still accurate" stamp
--       (Breada, Dec 1: daycares re-confirm constantly because naps,
--       diapers and feeding change fast in the first two years; the
--       brief a sitter works from is the live profile, and this stamp
--       is the family saying they checked it for THIS session). The
--       columns join the sits guard's frozen set, and
--       confirm_care_brief — person-matched exactly like build #10's
--       confirm_care (family owner, or the co-parent at 'full' under
--       their own share) — is the only write path.
--   §2  members: the home-awareness checklist gains the two flags
--       the member-row home record did not have (has_stairs,
--       has_pool, has_pets already exist), the approved outing
--       addresses (a parent-kept list of places a sitter may take
--       the children), and walkthrough_state — the "Complete your
--       children & home info" card's skip record, so a section a
--       parent skipped stays skipped on every device and can be
--       finished anytime. All additive; no data is written.
--
-- Out-of-band config: NONE new.
-- ============================================================================

-- ── §1 ── The per-session brief confirm ──────────────────────────
alter table public.sits
    add column if not exists brief_confirmed_at timestamptz,
    add column if not exists brief_confirmed_by uuid;

comment on column public.sits.brief_confirmed_at is
    'When a parent last confirmed the standing care brief is still accurate for this session (walkthrough build). Written only by confirm_care_brief.';
comment on column public.sits.brief_confirmed_by is
    'The family-side member who confirmed the brief (the booking parent, or the co-parent at ''full'' access).';

-- The guard as last re-issued by the fix pass §2, with exactly two
-- more frozen columns: the brief-confirm pair. confirm_care_brief
-- (§1b) raises the same bypass flag every other owning path raises;
-- service-role writers carry no auth.uid() and pass, as before.
create or replace function public.sits_guard_protected_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if auth.uid() is not null
       and coalesce(current_setting('opeari.sits_protected_bypass', true), '') <> '1' then
        if new.summary_share_token is distinct from old.summary_share_token
           or new.summary_share_created_at is distinct from old.summary_share_created_at
           or new.summary_share_expires_at is distinct from old.summary_share_expires_at
           or new.cancelled_by is distinct from old.cancelled_by
           or new.cancelled_at is distinct from old.cancelled_at
           or new.cancellation_note is distinct from old.cancellation_note
           or new.cancellation_email_sent_at is distinct from old.cancellation_email_sent_at
           or new.no_show_reported_by is distinct from old.no_show_reported_by
           or new.no_show_reported_at is distinct from old.no_show_reported_at
           or new.need_reopened_at is distinct from old.need_reopened_at
           or new.family_number_shared_until is distinct from old.family_number_shared_until
           or new.caregiver_number_shared_until is distinct from old.caregiver_number_shared_until
           or new.brief_confirmed_at is distinct from old.brief_confirmed_at
           or new.brief_confirmed_by is distinct from old.brief_confirmed_by
           or new.sit_date is distinct from old.sit_date
           or (new.status = 'cancelled' and old.status is distinct from 'cancelled') then
            raise exception 'these booking fields are managed by Opeari and cannot be changed directly';
        end if;
    end if;
    return new;
end;
$$;

-- §1b ── confirm_care_brief: build #10's confirm_care gate, narrowed
-- to the family side — confirming the brief is a parent's act (the
-- sitter confirms the booking itself through confirm_care, as
-- before). An unconfirmed brief never blocks care; the stamp is a
-- trust signal the sitter's care page reads back ("Confirmed by the
-- family on …").
create or replace function public.confirm_care_brief(p_sit_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
    v_access text;
begin
    select case
             when s.care_need_id is null then 'full'
             when exists (
                 select 1 from public.care_needs cn
                  where cn.id = s.care_need_id
                    and cn.co_parent_member_id = auth.uid()
             ) then (
                 select cn.co_parent_access
                   from public.care_needs cn
                  where cn.id = s.care_need_id
             )
             else 'view'
           end
      into v_access
      from public.sits s
     where s.id = p_sit_id;

    -- The brief columns are frozen for direct writes by the sits
    -- guard; this RPC is their owning path, so it raises the same
    -- transaction-local bypass flag the other owning paths raise.
    perform set_config('opeari.sits_protected_bypass', '1', true);

    update public.sits
       set brief_confirmed_at = now(),
           brief_confirmed_by = auth.uid()
     where id = p_sit_id
       and (family_member_id = auth.uid()
            or (co_parent_member_id = auth.uid() and v_access = 'full'));
end $$;
revoke execute on function public.confirm_care_brief(uuid) from public, anon;
grant execute on function public.confirm_care_brief(uuid) to authenticated;

-- ── §2 ── Home checklist, outing addresses, walkthrough state ────
alter table public.members
    add column if not exists has_steep_hill boolean default false,
    add column if not exists has_balcony_deck boolean default false,
    add column if not exists approved_outings jsonb not null default '[]'::jsonb,
    add column if not exists walkthrough_state jsonb not null default '{}'::jsonb;

comment on column public.members.has_steep_hill is
    'Home-awareness checklist (walkthrough build): a steep hill or driveway a sitter should know about before carrying a child up it.';
comment on column public.members.has_balcony_deck is
    'Home-awareness checklist (walkthrough build): a balcony or deck at the home.';
comment on column public.members.approved_outings is
    'Parent-kept list of places a sitter may take the children: [{name, address}]. Shown in a booking''s Care details; an empty list renders nothing.';
comment on column public.members.walkthrough_state is
    'The "Complete your children & home info" walkthrough''s state: {skipped: {<section key>: <iso timestamp>}}. Completion itself is always derived from the real records, never stored here.';
