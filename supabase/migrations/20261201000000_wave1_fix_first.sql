-- Wave 1 "Fix First" (2026-12-01) — data-layer truth & safety fixes
-- from the fresh-eyes audits (rounds 2 + 3) and the incorporation plan.
--
-- FILE ONLY — not applied to production by this build. Applies after
-- 20261130000300_chunk2.sql in the chain (it uses children_ages_only()
-- from that file). Every client change in this wave fails soft until
-- this migration is applied at ship time.
--
-- Sections:
--   1. Endorsement integrity (insert lanes + recipient hide-only)
--   2. Counterpart access window (members row + kids rows)
--   3. Ages-only in the data (event-invite preview, claim notification,
--      direct-select policy on care_needs)
--   4. Summary share-link expiry + revocation on account purge
--   5. Care-record integrity (updates lock when the session ends)
--   6. care_needs 'archived' status (backs the card's Archive action)

-- ══ 1. Endorsement integrity ════════════════════════════════════════
-- Before: the insert policies only required endorser/author = caller,
-- so any member could endorse anyone — including themselves, 5 stars,
-- in their own words. The update policy named "Recipients can update
-- own endorsements" carried no column limits, so the person an
-- endorsement describes could rewrite its rating and text.
--
-- After:
--   * INSERT lane A (member → member): recipient must not be the
--     caller, and a genuine relationship must exist — an accepted
--     connection, or a booking (a sits row) between the two in either
--     role. This matches the product: the profile endorse form is
--     offered to connections, and ReviewsPanel asks for endorsements
--     from connections.
--   * INSERT lane B (referral, recipient not yet a member): the
--     recipient_email lane the referral flow uses stays open — the
--     endorsement attaches when the person joins
--     (link_endorsements_on_signup) — except the caller cannot point
--     it at their own email.
--   * UPDATE: one policy admits author/endorser/recipient; a guard
--     trigger then splits the power — the RECIPIENT's power is
--     hide-only (only is_visible and updated_at may change), the
--     signup-link update (recipient_id NULL → the new member,
--     content untouched) is the one other recipient-side change
--     allowed, and authors keep editing their own words. The
--     party/provenance columns (author_id, endorser_id,
--     endorser_name, recipient_id, recipient_email, invite_id,
--     source, created_at) are frozen for EVERY member actor — the
--     delta audit found the author could otherwise UPDATE
--     recipient_id onto themselves and mint a self-endorsement.
--     Service-role/definer maintenance (purge, link trigger) runs
--     with auth.uid() null and passes.

drop policy if exists "Users can create endorsements" on public.endorsements;
drop policy if exists "endorsements_insert" on public.endorsements;
drop policy if exists "Recipients can update own endorsements" on public.endorsements;
drop policy if exists "endorsements_update" on public.endorsements;

create policy "endorsements_insert_guarded" on public.endorsements
  for insert to authenticated
  with check (
    auth.uid() is not null
    and (endorser_id is not null or author_id is not null)
    and (endorser_id is null or endorser_id = auth.uid())
    and (author_id is null or author_id = auth.uid())
    and (
      -- Lane B: referral endorsement for a not-yet-member, by email.
      (
        recipient_id is null
        and recipient_email is not null
        and btrim(recipient_email) <> ''
        and lower(btrim(recipient_email)) <>
            lower(coalesce((select m.email from public.members m
                            where m.id = auth.uid()), ''))
      )
      or
      -- Lane A: member-to-member requires a real relationship.
      (
        recipient_id is not null
        and recipient_id <> auth.uid()
        and (
          exists (
            select 1 from public.connections c
            where c.status = 'accepted'
              and ((c.requester_id = auth.uid() and c.recipient_id = endorsements.recipient_id)
                or (c.recipient_id = auth.uid() and c.requester_id = endorsements.recipient_id))
          )
          or exists (
            select 1 from public.sits s
            where (s.family_member_id = auth.uid() and s.caregiver_member_id = endorsements.recipient_id)
               or (s.caregiver_member_id = auth.uid() and s.family_member_id = endorsements.recipient_id)
          )
        )
      )
    )
  );

create policy "endorsements_update_guarded" on public.endorsements
  for update to authenticated
  using (author_id = auth.uid() or endorser_id = auth.uid() or recipient_id = auth.uid())
  with check (author_id = auth.uid() or endorser_id = auth.uid() or recipient_id = auth.uid());

create or replace function public.endorsements_guard_recipient_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_link boolean;
begin
  -- Definer/service maintenance (auth.uid() null — the account
  -- purge) is not a member edit and is not policed here.
  if auth.uid() is null then
    return new;
  end if;

  -- The signup-link case: a referral endorsement gains its
  -- recipient (link_endorsements_on_signup, a trigger on member
  -- insert). recipient_id may move from NULL onto the caller when
  -- the endorsement was addressed to the caller's own member
  -- email — the only move the trigger ever makes — and that one
  -- validated move is exempt from the freeze below; the recipient
  -- checks then apply to the rest of the row. Any other
  -- recipient_id move is forbidden outright, so an author cannot
  -- reassign an endorsement (to themselves or anyone else), and
  -- cannot steal an unattached endorsement addressed to someone
  -- else's email either.
  v_link := old.recipient_id is null
            and new.recipient_id is not null
            and new.recipient_id = auth.uid()
            and exists (
              select 1 from public.members m
              where m.id = new.recipient_id
                and lower(m.email) = lower(old.recipient_email)
            );
  if new.recipient_id is distinct from old.recipient_id and not v_link then
    raise exception 'endorsement content is not editable by its recipient';
  end if;

  -- Party / provenance columns are frozen for EVERY member actor
  -- (delta audit blocker 3): the author could previously UPDATE
  -- recipient_id — including onto themselves — and mint a
  -- self-endorsement the insert lanes would never have allowed.
  if new.id is distinct from old.id
     or new.author_id is distinct from old.author_id
     or new.endorser_id is distinct from old.endorser_id
     or new.endorser_name is distinct from old.endorser_name
     or new.recipient_email is distinct from old.recipient_email
     or new.invite_id is distinct from old.invite_id
     or new.source is distinct from old.source
     or new.created_at is distinct from old.created_at then
    raise exception 'endorsement content is not editable by its recipient';
  end if;

  -- Recipient control is HIDE-ONLY: every content column must be
  -- identical; only is_visible (and updated_at) may change. A
  -- member who is somehow both author and recipient gets this
  -- stricter lane.
  if auth.uid() = old.recipient_id or auth.uid() = new.recipient_id then
    if new.rating is distinct from old.rating
       or new.relationship is distinct from old.relationship
       or new.note is distinct from old.note
       or new.text is distinct from old.text then
      raise exception 'endorsement content is not editable by its recipient';
    end if;
    return new;
  end if;

  -- Authors/endorsers may still edit their own words (rating,
  -- text, relationship, note — the profile editor's update), but
  -- visibility is the recipient's control alone.
  if auth.uid() = old.author_id or auth.uid() = old.endorser_id then
    if new.is_visible is distinct from old.is_visible then
      raise exception 'endorsement content is not editable by its recipient';
    end if;
    return new;
  end if;

  -- Neither author, endorser, nor recipient; the RLS policy
  -- already denies this — belt and braces.
  raise exception 'endorsement content is not editable by its recipient';
end;
$function$;

drop trigger if exists endorsements_guard_recipient_update on public.endorsements;
create trigger endorsements_guard_recipient_update
  before update on public.endorsements
  for each row execute function public.endorsements_guard_recipient_update();

-- ══ 2. Counterpart access window ════════════════════════════════════
-- Before: is_sit_counterpart() and kids_select_for_sit_caregiver
-- granted reads on ANY booking that EVER existed — one Saturday in
-- 2026 was a permanent API key to the family's full member row
-- (street address, phone, email, home notes, emergency contact) and
-- every kids row, including children added later.
--
-- After: the same relationship, windowed. Access holds while a
-- booking between the two parties is upcoming or in progress
-- (session date today or later, with a one-day grace for late-night
-- finishes), and for 30 days after a completed session — long enough
-- for the summary, reflections, thank-yous and pay questions, which
-- is every legitimate post-care use. After the window, the parties
-- still see each other at the connection/preview tier (names,
-- avatars, profiles); the packet closes. Cancelled bookings grant
-- nothing. The family's own rows and household/co-parent access run
-- through other policies and are untouched.
--
-- The window predicate lives in one helper so the members policy and
-- the kids policy can never drift apart.

create or replace function public.sit_window_active(s public.sits)
returns boolean
language sql
stable
as $$
  select
    (s.status in ('confirmed', 'in_progress')
     and coalesce(s.sit_date, s.created_at::date) >= current_date - 1)
    or
    (s.status = 'completed'
     and coalesce(s.sit_date, s.created_at::date) >= current_date - 30);
$$;

create or replace function public.is_sit_counterpart(p_member_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.sits s
    where (s.family_member_id = p_member_id
        or s.caregiver_member_id = p_member_id
        or s.co_parent_member_id = p_member_id)
      and (auth.uid() = s.family_member_id
        or auth.uid() = s.caregiver_member_id
        or auth.uid() = s.co_parent_member_id)
      and public.sit_window_active(s)
  );
$$;

drop policy if exists "kids_select_for_sit_caregiver" on public.kids;
create policy "kids_select_for_sit_caregiver" on public.kids
  for select to authenticated
  using (exists (
    select 1 from public.sits s
    where s.family_member_id = kids.user_id
      and s.caregiver_member_id = auth.uid()
      and public.sit_window_active(s)
  ));

-- ══ 3. Ages-only in the data ════════════════════════════════════════
-- Chunk 2 ages-only'd the two community RPCs and every rendered
-- surface, but three payload paths still carried children's NAMES to
-- people who have not accepted anything:
--   a) get_event_invite_preview() — granted to ANON — returned the
--      raw children_display ("Kit, 2") in its JSON payload.
--   b) claim_event_invites() composed the claim notification body
--      from the raw children_display, names included.
--   c) The care_requests_read_visible_open policy let ANY signed-in
--      member select full care_needs rows (children_display,
--      notes_for_caregiver, everything) for open needs whose
--      visibility is 'public'/'caregivers'. Discovery runs through
--      the community RPCs (ages-only since chunk 2); connections
--      read through the connected-users policy. The wide policy goes.
-- Both functions are re-issued whole with only the children line
-- changed to children_ages_only() (chunk 2's SQL twin of the client
-- helper). need.title remains the family's own free text, unchanged.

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

drop policy if exists "care_requests_read_visible_open" on public.care_needs;

-- ══ 4. Summary share links: expiry + revocation ═════════════════════
-- Before: a summary share token never expired and survived account
-- deletion — the purge anonymized the sits row but left the token
-- live, so a public link to a named child's summary and photos
-- outlived the account it came from.
--
-- After: tokens carry an expiry, 90 days from creation — long enough
-- for a keepsake to circulate through a season of family life, short
-- enough that a forgotten link dies on its own. create_summary_share
-- renews an expired token instead of returning the dead one. The
-- purge (re-issued below with one added step) revokes the token on
-- every booking the departing member took part in, on either side:
-- the shared page's content is built from both parties' day, and the
-- deletion promise covers it. Existing live tokens are backfilled to
-- 90 days from this migration so no link in circulation dies at ship.

alter table public.sits
  add column if not exists summary_share_expires_at timestamptz;

update public.sits
   set summary_share_expires_at = now() + interval '90 days'
 where summary_share_token is not null
   and summary_share_expires_at is null;

create or replace function public.create_summary_share(p_sit_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  owner_id uuid;
  existing text;
  existing_expires timestamptz;
  new_token text;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  select family_member_id, summary_share_token, summary_share_expires_at
    into owner_id, existing, existing_expires
    from public.sits
   where id = p_sit_id;

  if owner_id is null then
    raise exception 'care session not found';
  end if;

  if owner_id <> me then
    raise exception 'only the parent can share this summary';
  end if;

  if existing is not null
     and (existing_expires is null or existing_expires > now()) then
    return existing;
  end if;

  new_token := encode(extensions.gen_random_bytes(32), 'hex');

  -- The wave-2 sits column guard lets only flag-raising RPCs move
  -- the share fields; this is one of them.
  perform set_config('opeari.sits_protected_bypass', '1', true);

  update public.sits
     set summary_share_token = new_token,
         summary_share_created_at = now(),
         summary_share_expires_at = now() + interval '90 days',
         updated_at = now()
   where id = p_sit_id;

  return new_token;
end;
$function$;

grant execute on function public.create_summary_share(uuid) to authenticated;

create or replace function public.revoke_summary_share(p_sit_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  owner_id uuid;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  select family_member_id into owner_id
    from public.sits
   where id = p_sit_id;

  if owner_id is null then
    raise exception 'care session not found';
  end if;

  if owner_id <> me then
    raise exception 'only the parent can share this summary';
  end if;

  -- Same wave-2 column-guard bypass as create_summary_share.
  perform set_config('opeari.sits_protected_bypass', '1', true);

  update public.sits
     set summary_share_token = null,
         summary_share_created_at = null,
         summary_share_expires_at = null,
         updated_at = now()
   where id = p_sit_id;
end;
$function$;

grant execute on function public.revoke_summary_share(uuid) to authenticated;

-- purge_deleted_accounts() re-issued whole (from
-- 20261128000200_account_deletion.sql) with ONE added step, marked
-- WAVE 1 below: share tokens on the departing member's bookings are
-- revoked as part of the purge. Nothing else changes.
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
    SELECT id FROM public.members
    WHERE deletion_requested_at IS NOT NULL
      AND purge_after IS NOT NULL
      AND purge_after <= now()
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

-- ══ 5. Care-record integrity ════════════════════════════════════════
-- Before: "Authors can edit their own updates" (build #21) let the
-- caregiver rewrite any of her updates at any time — including after
-- the day ended, which quietly unmakes the care record as evidence.
-- After: authorship still rules, but only while the session is live
-- (status confirmed or in progress). The moment the session is
-- completed, the feed is frozen as written, and reactions live in
-- their own tables, untouched.
--
-- The INSERT side gets the same freeze (delta audit blocker 5):
-- sit_core's insert policy had no status condition at all, so a
-- caregiver could append updates to a completed or cancelled
-- session forever — and an 'urgent' insert there fired the urgent
-- email for a booking that was already over. One narrow exception,
-- by design: the closing summary. The client's end-of-care flow
-- completes the booking first and then inserts its kind='summary'
-- record, so exactly one summary insert is allowed on a completed
-- booking that has no summary yet. A cancelled booking accepts
-- nothing.

drop policy if exists "Authors can edit their own updates" on public.sit_updates;
create policy "Authors can edit their own updates" on public.sit_updates
  for update to authenticated
  using (
    auth.uid() = author_member_id
    and exists (
      select 1 from public.sits s
      where s.id = sit_updates.sit_id
        and s.status in ('confirmed', 'in_progress')
    )
  )
  with check (
    auth.uid() = author_member_id
    and exists (
      select 1 from public.sits s
      where s.id = sit_updates.sit_id
        and s.status in ('confirmed', 'in_progress')
    )
  );

drop policy if exists "Caregiver writes sit updates" on public.sit_updates;
create policy "Caregiver writes sit updates" on public.sit_updates
  for insert to authenticated
  with check (
    auth.uid() = author_member_id
    and exists (
      select 1 from public.sits s
      where s.id = sit_updates.sit_id
        and s.caregiver_member_id = auth.uid()
        and (
          s.status in ('confirmed', 'in_progress')
          or (
            sit_updates.kind = 'summary'
            and s.status = 'completed'
            and not exists (
              select 1 from public.sit_updates u
              where u.sit_id = s.id and u.kind = 'summary'
            )
          )
        )
    )
  );

-- ══ 6. care_needs 'archived' status ═════════════════════════════════
-- Backs the care-need card's Archive action (Wave 1 client): a need
-- that has bookings is archived — never deleted — so the booking and
-- its care record survive. The status CHECK widens by one value;
-- nothing else about the row changes.

alter table public.care_needs
  drop constraint if exists care_requests_status_check;
alter table public.care_needs
  add constraint care_requests_status_check
  check (status = any (array['open', 'paused', 'filled', 'archived']));

-- ══ 7. Co-parent kids window (port, round 4) ════════════════════════
-- Round 4 caught what §2 missed: §2 windowed the CAREGIVER kids
-- policy, but its twin — kids_select_for_sit_coparent (round2 build)
-- — still grants read of ALL the family's kids rows off ANY booking
-- ever shared with the co-parent, with no window at all. The
-- co-parent slot is not always a spouse: it is whoever gets shared
-- with (a grandparent, a friend, an ex), so one shared Saturday was
-- the same permanent grant §2 closed, wearing a family label.
--
-- After: the identical window as the caregiver policy — the shared
-- sit_window_active() helper, so the two policies can never drift
-- apart. Household members' standing access to the family record is
-- the households stage-2 cutover's job (its migration is not in this
-- chain); until it lands, a co-parent's kids read runs through this
-- windowed policy like everyone else's.

drop policy if exists "kids_select_for_sit_coparent" on public.kids;
create policy "kids_select_for_sit_coparent" on public.kids
  for select to authenticated
  using (exists (
    select 1 from public.sits s
    where s.family_member_id = kids.user_id
      and s.co_parent_member_id = auth.uid()
      and public.sit_window_active(s)
  ));
