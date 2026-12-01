-- Batch 1 (2026-12-01) — data-layer quick fixes from the delta
-- audit's still-open ledger ("work through all 40", batch 1 of the
-- program Breada approved 2026-12-01).
--
-- FILE ONLY — not applied to production by this build. Applies
-- after 20261201000200_password_reset_requests.sql; the ship
-- manifest is now FIVE migrations:
--   1. 20261130000300_chunk2.sql
--   2. 20261201000000_wave1_fix_first.sql
--   3. 20261201000100_wave2_cancel_urgent_contacts.sql
--   4. 20261201000200_password_reset_requests.sql
--   5. 20261201000300_batch1.sql  (this file)
--
-- Sections:
--   1. G-B: members_preview trimmed + privacy_appear_in_search
--      honored for anonymous readers (items 1 + 2)
--   2. members_connected: test-account invisibility (item 2)
--   3. Deletion grace gate trigger (item 3)
--   4. purge_deleted_accounts re-issued: grace enforced in the
--      purge itself (item 3) + Lane B endorsements reached by
--      email (item 6c)
--   5. Event-invite token expiry (item 4, G-C)
--   6. get_connected_member_profile fixed (item 5) +
--      get_opportunity_cards, same defect (flagged extension)
--   7. Endorsement Lane B readability (item 6b)

-- ══ 1. members_preview: trim + search privacy (G-B) ═══════════════
-- Before: the preview view carried the full discovery profile —
-- bio, num_kids, children_age_groups, care_types, availability
-- days AND blocks, budget tiers, zip code — readable by ANON for
-- every member, and privacy_appear_in_search was never consulted.
--
-- After: the view carries exactly the name tier the client ever
-- selects from it (verified across src: id, first_name,
-- last_initial, role, avatar_url, is_test, neighborhood,
-- privacy_show_location — neighborhood also feeds
-- posts_with_author's author JSON, and privacy_show_location is
-- the boolean gate JobDetail renders the neighborhood line
-- behind; it is a flag, not data, per Build #27's own rationale
-- for including it). The discovery
-- fields leave the view entirely; discovery itself runs through
-- the gated RPCs and the connection-tier view, not this one.
-- Anonymous readers additionally see only members who opted in to
-- appearing in search (privacy_appear_in_search); signed-in
-- members keep every row, because this view is also the app's
-- name-resolution path (reactions, shares, request cards) for
-- people the viewer is already transacting with — opting out of
-- search must not erase a sitter's name from her own bookings.
-- Item 2's test filter (below) applies to both audiences.
--
-- posts_with_author depends on members_preview (author JSON uses
-- first_name / role / neighborhood — all retained), so it is
-- dropped and recreated identically around the view swap. The
-- drops are deliberately NOT cascaded: an unknown dependent in
-- the live schema should fail this migration loudly at the
-- staging rehearsal, not vanish silently.

drop view if exists public.posts_with_author;
drop view if exists public.members_preview;

create view public.members_preview
with (security_invoker = off) as
select
  m.id,
  m.first_name,
  m.role,
  m.neighborhood,
  m.avatar_url,
  left(m.last_name, 1) as last_initial,
  m.is_test,
  m.privacy_show_location
from public.members m
where
  -- G-B: anonymous callers see only members who opted in to
  -- appearing in search.
  (auth.uid() is not null or coalesce(m.privacy_appear_in_search, true))
  -- Item 2: test-account invisibility at the data layer — a test
  -- row surfaces only to itself or to another test account (the
  -- community RPCs' owner.is_test = me_is_test rule, builds
  -- #45/#49 and chunk 2, now in the view as well).
  and (
    not coalesce(m.is_test, false)
    or m.id = auth.uid()
    or exists (
      select 1 from public.members me
      where me.id = auth.uid() and coalesce(me.is_test, false)
    )
  );

grant select on public.members_preview to anon, authenticated, service_role;

create or replace view public.posts_with_author as
 select p.id,
    p.author_id,
    p.type,
    p.content,
    p.context_type,
    p.neighborhood,
    p.created_at,
    jsonb_build_object('first_name', m.first_name, 'role', m.role, 'neighborhood', m.neighborhood) as author
   from public.posts p
     join public.members_preview m on m.id = p.author_id;

-- ══ 2. members_connected: test-account invisibility ═══════════════
-- Recreated from the socials opt-in definition (the current one in
-- the chain — handles nulled unless opted in, unchanged) with ONE
-- addition, marked BATCH 1 in the body: the same test-account
-- filter as section 1. Build #27 added is_test to this view so
-- clients could filter; the filter now lives in the view itself,
-- so a test account cannot surface to a real member through the
-- connection tier either. (The view's own WHERE already limits
-- rows to the viewer and their accepted connections; the filter
-- narrows that further for test rows.)

drop view if exists public.members_connected;

create view public.members_connected
with (security_invoker = off) as
select
  id,
  first_name,
  last_name,
  zip_code,
  role,
  num_kids,
  kids_ages,
  care_types,
  schedule_preferences,
  bio,
  profile_complete,
  waitlist_entry_id,
  created_at,
  updated_at,
  also_open_to,
  situation,
  timeline,
  neighborhood,
  schedule_flexible,
  caregiver_work_types,
  ready_to_start,
  user_intent,
  vetting_required,
  vetting_status,
  vetting_types,
  vetting_fee_acknowledged,
  metadata,
  other_needs,
  schedule,
  onboarding_complete,
  availability_days,
  availability_blocks,
  special_availability,
  children_age_groups,
  budget_tiers,
  transportation_required,
  language_requirement,
  require_identity_verified,
  require_background_verified,
  languages,
  availability_detail,
  roles,
  avatar_url,
  comfortable_with_pets,
  smoke_free_required,
  willing_to_travel,
  available_overnight,
  privacy_show_full_name,
  privacy_show_location,
  privacy_show_phone,
  privacy_appear_in_search,
  privacy_show_socials,
  phone_verified,
  case when m.id = auth.uid() or coalesce(m.privacy_show_socials, false)
       then m.instagram_handle end as instagram_handle,
  case when m.id = auth.uid() or coalesce(m.privacy_show_socials, false)
       then m.linkedin_url end as linkedin_url,
  case when m.id = auth.uid() or coalesce(m.privacy_show_socials, false)
       then m.facebook_url end as facebook_url,
  care_need_options,
  care_offer_options,
  care_specific_needs,
  current_care_setup,
  hosting_interest,
  target_budget_range,
  target_budget,
  budget_tier,
  support_offered,
  support_needed,
  support_notes,
  weekly_schedule,
  available_to_help_schedule,
  notification_prefs,
  matching_prefs,
  village_prefs,
  schedule_notes,
  timezone,
  is_test
from public.members m
where (
  id = auth.uid()
  or exists (
    select 1
    from public.connections c
    where c.status = 'accepted'
      and ((c.requester_id = auth.uid() and c.recipient_id = m.id)
        or (c.requester_id = m.id and c.recipient_id = auth.uid()))
  )
)
-- BATCH 1 (item 2): test-account invisibility at the data layer.
-- A test row surfaces only to itself or to another test account —
-- the same rule the community RPCs already apply
-- (owner.is_test = me_is_test, builds #45/#49, chunk 2). A real
-- member can no longer receive a test account from this view even
-- if a client forgets to filter.
and (
  not coalesce(m.is_test, false)
  or m.id = auth.uid()
  or exists (
    select 1 from public.members me
    where me.id = auth.uid() and coalesce(me.is_test, false)
  )
);

grant select on public.members_connected to anon, authenticated, service_role;
-- ══ 3. Deletion grace gate (item 3) ═══════════════════════════════
-- Before: the 30-day grace existed only as two client-written
-- timestamps. The Settings panel computes purge_after in the
-- browser and UPDATEs both columns directly, so any caller with
-- the member's session could set deletion_requested_at in the
-- past — or purge_after to yesterday — and the purge would honor
-- it. The gate was client-side only (delta audit, Area 5).
--
-- After: a BEFORE UPDATE trigger owns the pair. The moment a
-- request appears, the server stamps it with its own clock and a
-- full 30 days; while a request is pending, neither value can be
-- moved by any UPDATE (the request can still be cancelled by
-- clearing both, which is the sign-in flow's path). Section 4's
-- purge additionally refuses rows whose request is younger than
-- 30 days, whatever the stored purge_after says. The purge stays
-- manual and unscheduled — scheduling it is Breada's separate
-- call, untouched here. The clamp applies to every updater,
-- including admin tooling: a deletion request always means a
-- fresh 30 days.

create or replace function public.members_deletion_gate()
returns trigger
language plpgsql
as $function$
begin
  if old.deletion_requested_at is null and new.deletion_requested_at is not null then
    -- A deletion request starts now, on the server's clock, with
    -- the full grace — caller-supplied timestamps are replaced.
    new.deletion_requested_at := now();
    new.purge_after := now() + interval '30 days';
  elsif old.deletion_requested_at is not null and new.deletion_requested_at is not null then
    -- While a request is pending its clock cannot move — neither
    -- backdated toward an early purge nor quietly extended.
    new.deletion_requested_at := old.deletion_requested_at;
    new.purge_after := old.deletion_requested_at + interval '30 days';
  end if;
  return new;
end;
$function$;

drop trigger if exists members_deletion_gate on public.members;
create trigger members_deletion_gate
  before update on public.members
  for each row execute function public.members_deletion_gate();

-- ══ 4. Purge re-issued: grace belt + Lane B reach ═════════════════
-- purge_deleted_accounts() re-issued whole from the Wave 1 version
-- (the current one in the chain) with exactly two changes, each
-- marked BATCH 1 in the body: the target selection also requires
-- the request itself to be 30+ days old (item 3's belt), and the
-- endorsement cleanup also reaches unattached Lane B rows by the
-- purged member's email (item 6c). Nothing else changes.

CREATE OR REPLACE FUNCTION public.purge_deleted_accounts()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, storage
AS $function$
DECLARE
  target record;
  purged integer := 0;
BEGIN
  FOR target IN
    SELECT id, email FROM public.members
    WHERE deletion_requested_at IS NOT NULL
      AND purge_after IS NOT NULL
      AND purge_after <= now()
      -- BATCH 1 (item 3): the grace is enforced here, in the purge
      -- itself — a full 30 days must have passed since the request,
      -- whatever purge_after says. The members_deletion_gate trigger
      -- (section 3) keeps the stored pair honest; this condition is
      -- the belt that holds even if a row was written some other way.
      AND deletion_requested_at <= now() - interval '30 days'
  LOOP
    -- Anonymize shared sits on the departing side (rows survive via SET NULL)
    UPDATE public.sits SET family_display_name = 'Former member'
      WHERE family_member_id = target.id;
    UPDATE public.sits SET caregiver_display_name = 'Former member'
      WHERE caregiver_member_id = target.id;

    -- WAVE 1: revoke summary share links on every booking the
    -- departing member took part in, on either side — the public
    -- link must not outlive the account.
    UPDATE public.sits
       SET summary_share_token = NULL,
           summary_share_created_at = NULL,
           summary_share_expires_at = NULL
     WHERE family_member_id = target.id
        OR caregiver_member_id = target.id;

    -- Storage: SQL deletion from storage.objects is blocked by Supabase
    -- (protect_delete), so queue the objects they uploaded for removal
    -- through the Storage API (see storage_purge_queue).
    INSERT INTO public.storage_purge_queue (bucket_id, object_name, member_id)
    SELECT bucket_id, name, target.id FROM storage.objects
    WHERE (bucket_id = 'sit-photos' AND owner = target.id)
       OR (bucket_id = 'avatars'
           AND (owner = target.id OR name LIKE target.id::text || '/%'));

    -- Their own content and records (explicit where FKs do not cascade)
    DELETE FROM public.sit_updates WHERE author_member_id = target.id;
    DELETE FROM public.messages WHERE sender_id = target.id;
    DELETE FROM public.notifications WHERE user_id = target.id;
    DELETE FROM public.kids WHERE user_id = target.id;
    DELETE FROM public.care_needs WHERE member_id = target.id;
    DELETE FROM public.connections
      WHERE requester_id = target.id OR recipient_id = target.id;
    DELETE FROM public.interest_requests WHERE caregiver_id = target.id;
    DELETE FROM public.endorsements
      WHERE author_id = target.id OR endorser_id = target.id OR recipient_id = target.id;
    -- BATCH 1 (item 6c): referral endorsements addressed to the
    -- departing member's email but never attached (recipient_id
    -- NULL) are unreachable by the id-keyed delete above; reach
    -- them by the email they were written to.
    DELETE FROM public.endorsements
      WHERE recipient_id IS NULL
        AND recipient_email IS NOT NULL
        AND target.email IS NOT NULL
        AND lower(btrim(recipient_email)) = lower(btrim(target.email));
    DELETE FROM public.invites WHERE inviter_id = target.id;
    DELETE FROM public.member_schedule WHERE member_id = target.id;
    DELETE FROM public.caregiver_referrals
      WHERE caregiver_id = target.id OR referrer_id = target.id;
    DELETE FROM public.saved_matches
      WHERE saver_id = target.id OR saved_member_id = target.id;
    DELETE FROM public.user_preferences WHERE user_id = target.id;
    DELETE FROM public.public_profiles WHERE user_id = target.id;
    DELETE FROM public.comment_likes WHERE user_id = target.id;
    DELETE FROM public.post_likes WHERE user_id = target.id;
    DELETE FROM public.post_comments WHERE author_id = target.id;
    DELETE FROM public.post_reports WHERE reporter_id = target.id;
    UPDATE public.content_reports SET reviewed_by = NULL WHERE reviewed_by = target.id;
    DELETE FROM public.posts WHERE author_id = target.id;
    DELETE FROM public.caregiver_profiles WHERE user_id = target.id;

    -- The member row (remaining child rows cascade; sits keep their
    -- anonymized snapshot and lose only the departed side's FK)
    DELETE FROM public.members WHERE id = target.id;

    -- The login itself
    DELETE FROM auth.users WHERE id = target.id;

    purged := purged + 1;
  END LOOP;
  RETURN purged;
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.purge_deleted_accounts() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.purge_deleted_accounts() FROM anon;
REVOKE EXECUTE ON FUNCTION public.purge_deleted_accounts() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.purge_deleted_accounts() TO service_role;
-- ══ 5. Event-invite token expiry (item 4, G-C) ════════════════════
-- Before: an event_invites token was a permanent bearer capability
-- — the public preview RPC answered it forever, and the claim path
-- would honor it whenever the invitee eventually joined.
--
-- After: invites carry expires_at, set 90 days out — the same
-- window Wave 1 gave summary share links, and long enough to
-- cover the full 60-day planning horizon plus the event itself.
-- (JUDGMENT CALL, flagged for veto: 90 days, chosen for
-- consistency with the summary-share convention.) Existing rows
-- are backfilled from their creation date, so a link already in
-- circulation keeps the remainder of its 90 days rather than
-- dying at ship. The preview answers an expired token exactly
-- like an unknown one (found: false — the landing page's
-- unavailable state, the shared-summary fail-soft pattern), and
-- the claim loop skips expired rows. The need TITLE traveling in
-- the teaser is unchanged — retained by design in Wave 1.

alter table public.event_invites
  add column if not exists expires_at timestamptz;

alter table public.event_invites
  alter column expires_at set default (now() + interval '90 days');

update public.event_invites
   set expires_at = created_at + interval '90 days'
 where expires_at is null;

comment on column public.event_invites.expires_at is
  'When the invite token stops working (preview + claim). Set 90 days from creation, matching the summary-share window.';

-- get_event_invite_preview re-issued from the Wave 1 version with
-- the expiry check marked BATCH 1; the ages-only children line and
-- everything else are Wave 1's, unchanged.

create or replace function public.get_event_invite_preview(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  inv public.event_invites;
  need public.care_needs;
  inviter public.members;
  kids text;
begin
  select * into inv from public.event_invites where token = p_token;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  -- BATCH 1 (item 4): an expired invite answers exactly like an
  -- unknown token — the landing page shows its unavailable state
  -- and nothing about the need leaks past the date.
  if inv.expires_at is not null and inv.expires_at <= now() then
    return jsonb_build_object('found', false);
  end if;

  select * into need from public.care_needs where id = inv.care_need_id;
  select * into inviter from public.members where id = inv.inviter_member_id;

  kids := nullif(need.children_display, '');
  if kids is null and need.notes_for_caregiver is not null then
    kids := nullif(substring(need.notes_for_caregiver from 'Children:\s*([^\n;]+)'), '');
  end if;
  -- Wave 1: ages only leave the server on this pre-acceptance,
  -- anon-readable surface — never the names inside the raw line.
  kids := public.children_ages_only(kids);

  return jsonb_build_object(
    'found', true,
    'status', inv.status,
    'inviter_name', case
      when inviter.first_name is null then 'A neighbor'
      when coalesce(inviter.last_name, '') = '' then inviter.first_name
      else inviter.first_name || ' ' || left(inviter.last_name, 1) || '.'
    end,
    'inviter_first_name', coalesce(inviter.first_name, 'Your host'),
    'children_display', kids,
    'neighborhood', inviter.neighborhood,
    'kind', need.kind,
    'care_type', need.care_type,
    'title', need.title,
    'hourly_rate', need.hourly_rate,
    'start_date', need.start_date,
    'end_date', need.end_date,
    'start_time', need.start_time,
    'end_time', need.end_time,
    'duration_type', need.duration_type,
    'days_needed', need.days_needed,
    'cadence', need.cadence
  );
end;
$$;

grant execute on function public.get_event_invite_preview(text) to anon, authenticated;
-- claim_event_invites re-issued from the Wave 1 version with the
-- expiry filter marked BATCH 1; the ages-only notification body
-- and everything else are Wave 1's, unchanged.

create or replace function public.claim_event_invites(p_token text default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  me public.members;
  inv record;
  need public.care_needs;
  inviter public.members;
  claimed_count integer := 0;
  sched text;
  kids text;
  body text;
  ntitle text;
begin
  if auth.uid() is null then
    return 0;
  end if;

  select * into me from public.members where id = auth.uid();
  if not found then
    return 0;
  end if;

  for inv in
    select * from public.event_invites
    where status in ('pending', 'sent')
      -- BATCH 1 (item 4): expired invites no longer claim.
      and (expires_at is null or expires_at > now())
      and (
        (p_token is not null and token = p_token)
        or lower(btrim(contact)) = lower(me.email)
        or (
          me.phone is not null
          and length(regexp_replace(contact, '\D', '', 'g')) >= 10
          and regexp_replace(contact, '\D', '', 'g') = regexp_replace(me.phone, '\D', '', 'g')
        )
      )
  loop
    select * into need from public.care_needs where id = inv.care_need_id;
    if not found then
      continue;
    end if;
    select * into inviter from public.members where id = inv.inviter_member_id;

    kids := nullif(need.children_display, '');
    if kids is null and need.notes_for_caregiver is not null then
      kids := nullif(substring(need.notes_for_caregiver from 'Children:\s*([^\n;]+)'), '');
    end if;
    -- Wave 1: the claim notification is a pre-acceptance surface —
    -- ages only, never names (the client generator already does this;
    -- the definer path now matches it).
    kids := coalesce(public.children_ages_only(kids), 'the kids');

    if need.start_date is not null then
      sched := to_char(need.start_date, 'Dy, Mon FMDD');
      if need.start_time is not null and need.end_time is not null then
        sched := sched || ' • ' || to_char(need.start_time, 'FMHH:MI AM') || ' – ' || to_char(need.end_time, 'FMHH:MI AM');
      end if;
    else
      sched := '';
    end if;

    ntitle := case
      when coalesce(need.title, '') <> '' then 'New childcare request: ' || need.title
      else 'New childcare request'
    end;

    body := coalesce(inviter.first_name, 'A neighbor')
      || case when coalesce(inviter.last_name, '') <> '' then ' ' || left(inviter.last_name, 1) || '.' else '' end
      || ' sent you a childcare request for ' || kids
      || case when sched <> '' then ' — ' || sched else '' end
      || case when need.hourly_rate is not null then ' · $' || to_char(need.hourly_rate, 'FM999990.##') || '/hr' else '' end
      || '.';

    insert into public.notifications (user_id, type, title, body, from_user_id, care_need_id, link)
    values (me.id, 'care_need', ntitle, body, inv.inviter_member_id, need.id, '/village');

    update public.event_invites
      set status = 'claimed', claimed_by_member_id = me.id, claimed_at = now(), updated_at = now()
      where id = inv.id;

    claimed_count := claimed_count + 1;
  end loop;

  return claimed_count;
end;
$$;

grant execute on function public.claim_event_invites(text) to authenticated;
-- ══ 6. get_connected_member_profile fixed (item 5) ═════════════════
-- Diagnosis, from source: the function's connection check reads
-- c.requestee_id, a column the connections table has never had in
-- this schema — its columns are requester_id and recipient_id
-- (the fossil survives in the unique constraint's NAME,
-- connections_requester_id_requestee_id_key, which is how the
-- stale identifier reads as plausible). plpgsql bodies are not
-- validated at creation, so the function was created happily and
-- then raised "column c.requestee_id does not exist" on every
-- call that reached the check — every non-self lookup, i.e. the
-- function's whole purpose. It failed closed: an exception, no
-- profile. (The self path, which returns before the check, is
-- the one path that ever worked.)
--
-- Fix: the two references now name the real column. The function
-- is re-issued whole from the baseline definition with ONLY that
-- change (diff-verified against the baseline at build time).
--
-- FLAGGED EXTENSION, same section: get_opportunity_cards() — the
-- RPC Village.tsx actually calls — carries the identical fossil
-- in six places across its three connection subqueries, and
-- fails the same way whenever a caregiver opens the village
-- opportunities path. It is re-issued whole from the baseline
-- with only the identifier corrected. (The audit named only
-- get_connected_member_profile; the extension is flagged in the
-- batch report for adjudication.)

CREATE OR REPLACE FUNCTION public.get_connected_member_profile(member_id uuid)
 RETURNS TABLE(id uuid, first_name text, last_name text, role text, bio text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- must be authed
  if auth.uid() is null then
    raise exception 'Unauthorized';
  end if;

  -- allow self
  if member_id = auth.uid() then
    return query
    select m.id, m.first_name, m.last_name, m.role::text, m.bio
    from public.members m
    where m.id = member_id;
    return;
  end if;

  -- require accepted connection in either direction
  if not exists (
    select 1
    from public.connections c
    where c.status = 'accepted'
      and (
        (c.requester_id = auth.uid() and c.recipient_id = member_id)
        or
        (c.recipient_id = auth.uid() and c.requester_id = member_id)
      )
  ) then
    raise exception 'Not connected';
  end if;

  return query
  select m.id, m.first_name, m.last_name, m.role::text, m.bio
  from public.members m
  where m.id = member_id;
end;
$function$;CREATE OR REPLACE FUNCTION public.get_opportunity_cards()
 RETURNS TABLE(request_id uuid, area_bucket text, care_type text, days_needed text[], time_windows text[], age_bands text[], start_timeframe text, pay_band text, requirements text[], notes_for_caregiver text, visibility text, mutual_connections_count integer, already_expressed_interest boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Unauthorized';
  end if;

  -- caregiver gate
  if not exists (
    select 1
    from public.members m
    where m.id = auth.uid()
      and ('caregiver' = any(coalesce(m.roles, '{}'::text[])))
  ) then
    raise exception 'Forbidden';
  end if;

  return query
  with my_connections as (
    select
      case
        when c.requester_id = auth.uid() then c.recipient_id
        else c.requester_id
      end as connected_id
    from public.connections c
    where (c.requester_id = auth.uid() or c.recipient_id = auth.uid())
      and c.status = 'accepted'
  ),
  family_connections as (
    select
      cr.member_id as family_id,
      case
        when c.requester_id = cr.member_id then c.recipient_id
        else c.requester_id
      end as connected_id
    from public.care_requests cr
    join public.connections c
      on (c.requester_id = cr.member_id or c.recipient_id = cr.member_id)
    where c.status = 'accepted'
  )
  select
    cr.id,
    cr.area_bucket,
    cr.care_type,
    cr.days_needed,
    cr.time_windows,
    cr.age_bands,
    cr.start_timeframe,
    cr.pay_band,
    cr.requirements,
    cr.notes_for_caregiver,
    cr.visibility,

    coalesce((
      select count(*)::int
      from (
        select connected_id from my_connections
        intersect
        select connected_id from family_connections fc
        where fc.family_id = cr.member_id
      ) x
    ), 0) as mutual_connections_count,

    exists (
      select 1
      from public.interest_requests ir
      where ir.request_id = cr.id
        and ir.caregiver_id = auth.uid()
    ) as already_expressed_interest

  from public.care_requests cr
  where cr.status = 'open'
    and (
      -- Village-only: caregiver must be directly connected to the family
      (cr.visibility = 'village_only' and exists (
        select 1
        from public.connections c
        where c.status = 'accepted'
          and (
            (c.requester_id = auth.uid() and c.recipient_id = cr.member_id)
            or
            (c.recipient_id = auth.uid() and c.requester_id = cr.member_id)
          )
      ))

      -- Local: implemented for future; you can hide in UI for v1
      or (cr.visibility = 'local' and exists (
        select 1
        from public.members m
        where m.id = auth.uid()
          and ('caregiver' = any(coalesce(m.roles, '{}'::text[])))
          and left(coalesce(m.zip_code,''), 3) = cr.area_bucket
          and m.vetting_status in ('approved','verified')
      ))
    );
end;
$function$;
-- ══ 7. Endorsement Lane B readability (item 6b) ════════════════════
-- Before: two duplicate SELECT policies (baseline) made every
-- is_visible endorsement readable TO PUBLIC — including Lane B
-- referral endorsements whose recipient has never joined: a
-- fabricated praise (or a fabricated 1-star) planted against any
-- email address was publicly readable from the moment it was
-- written, and attached on signup already public.
--
-- After: public readability requires the endorsement to be
-- attached to a member (recipient_id set) AND visible. An
-- unattached Lane B row is readable only by its author/endorser
-- (their own sent list) until the signup link attaches it; from
-- then on it behaves like any Lane A endorsement — public when
-- visible, always readable by its parties, and hideable by its
-- recipient through the control Batch 1 adds to Settings →
-- Reviews (the DB layer for that control — Wave 1's
-- hide-only recipient update — already exists). The subject
-- NOTIFICATION email is deliberately not built here: it rides
-- Build #1's email machinery (carried forward, per the batch
-- brief).

drop policy if exists "Anyone can view visible endorsements" on public.endorsements;
drop policy if exists "endorsements_select" on public.endorsements;

create policy "endorsements_select_public" on public.endorsements
  for select to public
  using (is_visible = true and recipient_id is not null);

create policy "endorsements_select_parties" on public.endorsements
  for select to authenticated
  using (
    recipient_id = auth.uid()
    or author_id = auth.uid()
    or endorser_id = auth.uid()
  );
