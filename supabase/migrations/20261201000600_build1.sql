-- ============================================================================
-- Build #1 (2026-12-01): the approval-flow rebuild, WITH the gate
-- ============================================================================
-- The incorporation plan's Build #1, with its hard amendment: the
-- door and the gate ship in the SAME release. Until now, approving a
-- waitlist row sent an emailed invite link through the vendor's
-- broken link path (ticket SU-574355) and created nothing — every
-- new member cost Breada a manual rescue (the Nov 29 Khamarie
-- pattern). And the moment the door worked, it would have been a
-- breach: ensureMemberRow created a member row for ANY
-- authenticated user, so anyone who obtained an auth account was a
-- member. Round 3's Fix First 9 said the same thing from the audit
-- side: member creation is not enforced server-side.
--
-- FILE ONLY in this build — applied at ship time. The client changes
-- in the same bundle fail soft until it lands (guarded RPC call with
-- a pre-migration fallback in ensureMemberRow; the pending screen
-- fails open on read errors, mirroring the deletion gate).
--
-- Ship manifest position: EIGHTH of the Dec-1 package, after
--   1. 20261130000300_chunk2.sql
--   2. 20261201000000_wave1_fix_first.sql
--   3. 20261201000100_wave2_cancel_urgent_contacts.sql
--   4. 20261201000200_password_reset_requests.sql
--   5. 20261201000300_batch1.sql
--   6. 20261201000400_batch2.sql
--   7. 20261201000500_batch3.sql
--   8. 20261201000600_build1.sql  (this file)
--
-- Sections:
--   1. member_approvals — the allowlist the gate consults, plus the
--      backfill that makes every existing member (and every
--      already-approved waitlist row) approved by construction.
--   2. has_member_approval() — the definer helper the INSERT policy
--      and the RPC share.
--   3. The members INSERT gate — "members_insert_own" replaced by a
--      policy that also requires an approval on file.
--   4. ensure_member_from_approval() — the definer RPC the client
--      calls instead of inserting directly: approval on file (or an
--      event invite addressed to this caller) creates the row;
--      anything else answers 'pending' and creates nothing.
--   5. G-A — conversations require a relationship, at the data
--      layer: the INSERT policy AND the get_or_create_conversation
--      definer RPC (which bypasses policies) both check
--      has_message_relationship().
--   6. Invite-claim binding — claim_event_invites re-issued from
--      the Batch 1 version with the bare-token lane removed: a
--      token no longer claims anything by itself; the claimer's
--      email or phone must match the invite's contact. A presented
--      token whose contact does not match returns -1 (fail-soft
--      "not yours"), distinct from 0 (nothing to claim).
--   7. Household-invite accept also writes an approval (the
--      allowlist stays complete if a row is ever re-created).
--   8. Lane B endorsement notification — endorsements gains the
--      notification stamp; a trigger on Lane B inserts calls the
--      send-endorsement-email Netlify function via pg_net (the
--      build #41 / Wave 2 pattern; warn-and-skip when unconfigured).
--
-- Out-of-band config this build adds (insert into private_config /
-- Netlify env at ship time, following the urgent/cancellation
-- pattern — the trigger skips quietly until both exist):
--   private_config: endorsement_email_function_url
--                   = https://opeari.com/.netlify/functions/send-endorsement-email
--   private_config: endorsement_email_secret = <generate a fresh secret>
--   Netlify env:    ENDORSEMENT_EMAIL_SECRET = <the same secret>
-- The approval function (netlify/functions/approve-waitlist-user.js)
-- needs NO new config: it keeps the admin page's existing
-- x-admin-secret / NETLIFY_ADMIN_SECRET convention and the
-- RESEND_API_KEY / SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY env the
-- other functions already use.
-- ============================================================================

-- ── 1 ── member_approvals: the allowlist ───────────────────────────
-- One row per approved person, keyed by email (case-insensitive).
-- Written ONLY by service-role / definer paths: the approval
-- function (§header), ensure_member_from_approval (§4, event-invite
-- lane), claim/accept definer RPCs (§6 writes nothing — the RPC in
-- §4 writes the approval before the member row exists;
-- accept_household_invite in §7), and the backfill below. App roles
-- get NO access at all — the table is read through the definer
-- helpers in §2/§4, never directly.
create table if not exists public.member_approvals (
    id uuid primary key default gen_random_uuid(),
    email text not null,
    auth_user_id uuid,
    source text not null
        check (source in ('waitlist_approval', 'event_invite',
                          'household_invite', 'admin', 'existing_member')),
    source_ref uuid,
    created_at timestamptz not null default now(),
    created_by text
);

create unique index if not exists member_approvals_email_key
    on public.member_approvals (lower(email));
create index if not exists member_approvals_auth_user_idx
    on public.member_approvals (auth_user_id);

alter table public.member_approvals enable row level security;
revoke all on table public.member_approvals from anon, authenticated;

comment on table public.member_approvals is
    'Build #1: the member-creation allowlist. A members row may be created only for an email/auth user with a row here (or by a definer/service path that writes one first).';

-- Backfill: every existing member is approved by construction (this
-- is also what keeps Breada''s own accounts — her parent account,
-- the Carrie test caregiver, the +alias test accounts, Christian —
-- creating rows exactly as before if a row is ever re-created), and
-- every waitlist row already marked approved under the old flow
-- carries its approval forward, so the people Breada already said
-- yes to are not re-gated.
insert into public.member_approvals (email, auth_user_id, source, source_ref, created_by)
select m.email, m.id, 'existing_member', m.id, 'build1 backfill'
  from public.members m
 where m.email is not null and btrim(m.email) <> ''
on conflict (lower(email)) do nothing;

insert into public.member_approvals (email, source, source_ref, created_by)
select w.email, 'waitlist_approval', w.id, 'build1 backfill'
  from public.waitlist w
 where w.status = 'approved'
   and w.email is not null and btrim(w.email) <> ''
on conflict (lower(email)) do nothing;

-- ── 2 ── has_member_approval() ─────────────────────────────────────
-- SECURITY DEFINER: the INSERT policy (§3) evaluates this with the
-- caller's rights, and member_approvals is revoked from app roles —
-- definer is what lets the check read the table at all (the
-- is_approved_caregiver pattern, build #45).
create or replace function public.has_member_approval(
    p_auth_user_id uuid, p_email text
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1
          from public.member_approvals a
         where (p_auth_user_id is not null and a.auth_user_id = p_auth_user_id)
            or (p_email is not null and btrim(p_email) <> ''
                and lower(a.email) = lower(btrim(p_email)))
    );
$$;

revoke execute on function public.has_member_approval(uuid, text) from public, anon;
grant execute on function public.has_member_approval(uuid, text) to authenticated, service_role;

-- ── 3 ── The members INSERT gate ───────────────────────────────────
-- Before: "members_insert_own" admitted any authenticated user
-- inserting their own row — an auth account WAS a membership.
--
-- After: the same self-insert shape, plus an approval on file for
-- that auth user or email. Service role (the approval function)
-- and definer RPCs (§4) bypass RLS as usual and write the approval
-- first, so every legitimate creation path still works; a bare
-- authenticated insert with no approval behind it is refused by
-- the database, not by a client convention.
drop policy if exists "members_insert_own" on public.members;
drop policy if exists "members_insert_approved" on public.members;
create policy "members_insert_approved" on public.members
    for insert to authenticated
    with check (
        auth.uid() = id
        and public.has_member_approval(auth.uid(), email)
    );

-- ── 4 ── ensure_member_from_approval() ─────────────────────────────
-- The client's member-creation path (ensureMemberRow calls this
-- instead of upserting directly). Answers:
--   'member'  — a members row already exists for the caller.
--   'created' — an approval was on file (waitlist approval, an
--               earlier invite claim, the backfill) OR an event
--               invite is addressed to this caller's email/phone;
--               the approval is recorded if it came from an invite,
--               and the member row now exists.
--   'pending' — neither. NOTHING is created; the client shows the
--               awaiting-approval screen.
--   'no_auth' — no authenticated caller.
--
-- The row it creates mirrors src/lib/auth/ensureMemberRow.ts
-- exactly: same name/role/zip defaults from auth metadata, same
-- consent stamp. CONSENT VERSIONS ARE HARDCODED HERE — keep in
-- sync with TOS_VERSION / PRIVACY_VERSION in
-- src/lib/auth/ensureMemberRow.ts (2026-11-28 / 2026-01-01).
create or replace function public.ensure_member_from_approval()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
    v_uid uuid := auth.uid();
    v_email text;
    v_meta jsonb;
    v_phone text;
    v_approval public.member_approvals%rowtype;
    v_invite public.event_invites%rowtype;
    v_first text := '';
    v_last text := '';
    v_role text := 'family';
begin
    if v_uid is null then
        return 'no_auth';
    end if;

    if exists (select 1 from public.members where id = v_uid) then
        return 'member';
    end if;

    select u.email, u.raw_user_meta_data, u.phone
      into v_email, v_meta, v_phone
      from auth.users u
     where u.id = v_uid;
    if v_email is null then
        return 'no_auth';
    end if;
    v_meta := coalesce(v_meta, '{}'::jsonb);

    -- An approval already on file?
    select * into v_approval
      from public.member_approvals a
     where a.auth_user_id = v_uid
        or lower(a.email) = lower(v_email)
     order by a.created_at asc
     limit 1;

    if not found then
        -- The invite lane: an unexpired event invite ADDRESSED TO
        -- this caller — contact matches their account email, their
        -- auth phone, or a phone carried in their signup metadata.
        -- (claim_event_invites §6 then delivers the request itself,
        -- under the same match.)
        select * into v_invite
          from public.event_invites ei
         where ei.status in ('pending', 'sent')
           and (ei.expires_at is null or ei.expires_at > now())
           and (
                lower(btrim(ei.contact)) = lower(v_email)
                or (
                    nullif(regexp_replace(coalesce(v_phone, ''), '\D', '', 'g'), '') is not null
                    and length(regexp_replace(ei.contact, '\D', '', 'g')) >= 10
                    and regexp_replace(ei.contact, '\D', '', 'g')
                        = regexp_replace(v_phone, '\D', '', 'g')
                )
                or (
                    nullif(regexp_replace(coalesce(v_meta ->> 'phone', ''), '\D', '', 'g'), '') is not null
                    and length(regexp_replace(ei.contact, '\D', '', 'g')) >= 10
                    and regexp_replace(ei.contact, '\D', '', 'g')
                        = regexp_replace(v_meta ->> 'phone', '\D', '', 'g')
                )
           )
         order by ei.created_at asc
         limit 1;
        if found then
            insert into public.member_approvals
                (email, auth_user_id, source, source_ref, created_by)
            values
                (v_email, v_uid, 'event_invite', v_invite.id,
                 'ensure_member_from_approval')
            on conflict (lower(email)) do nothing;
            select * into v_approval
              from public.member_approvals a
             where lower(a.email) = lower(v_email)
             limit 1;
        end if;
    end if;

    if v_approval.id is null then
        return 'pending';
    end if;

    -- Bind the approval to this auth user for the next lookup.
    update public.member_approvals
       set auth_user_id = v_uid
     where id = v_approval.id
       and auth_user_id is null;

    -- Name defaults — ensureMemberRow's logic, verbatim in effect.
    v_first := coalesce(nullif(v_meta ->> 'first_name', ''), '');
    v_last := coalesce(nullif(v_meta ->> 'last_name', ''), '');
    if v_first = '' and coalesce(v_meta ->> 'full_name', '') <> '' then
        v_first := split_part(v_meta ->> 'full_name', ' ', 1);
        if position(' ' in (v_meta ->> 'full_name')) > 0 then
            v_last := substr(v_meta ->> 'full_name',
                             position(' ' in (v_meta ->> 'full_name')) + 1);
        end if;
    end if;

    -- Role defaults — a caregiver profile already on file wins,
    -- then the signup intent, exactly as ensureMemberRow reads them.
    if exists (select 1 from public.caregiver_profiles cp where cp.user_id = v_uid)
       or (v_meta ->> 'intent') in ('caregiver', 'providing') then
        v_role := 'caregiver';
    end if;

    insert into public.members (
        id, email, first_name, last_name, role, onboarding_complete,
        zip_code, waitlist_entry_id,
        tos_accepted_at, tos_version,
        privacy_accepted_at, privacy_version,
        liability_acknowledged_at
    ) values (
        v_uid, v_email,
        coalesce(nullif(v_first, ''), 'New'),
        coalesce(nullif(v_last, ''), 'Member'),
        v_role, false,
        nullif(v_meta ->> 'zip_code', ''),
        case when v_approval.source = 'waitlist_approval'
             then v_approval.source_ref end,
        now(), '2026-11-28',
        now(), '2026-01-01',
        now()
    )
    on conflict (id) do nothing;

    return 'created';
end;
$$;

revoke execute on function public.ensure_member_from_approval() from public, anon;
grant execute on function public.ensure_member_from_approval() to authenticated;

-- ── 5 ── G-A: conversations require a relationship ─────────────────
-- Before: "conversations_insert_own" admitted a conversation
-- between ANY two members — being a participant was the only
-- condition — and get_or_create_conversation (SECURITY DEFINER)
-- bypassed even that. The Messages UI only ever offers people the
-- viewer already has a relationship with (the chunk-1 picker runs
-- over accepted connections); the data layer now says the same.
--
-- A relationship is any of: an accepted connection in either
-- direction; a shared booking (the two are family/caregiver/
-- co-parent of the same sits row, in any seat pairing); or a
-- shared household.
create or replace function public.has_message_relationship(
    p_a uuid, p_b uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select p_a is not null and p_b is not null and p_a <> p_b and (
        exists (
            select 1 from public.connections c
             where c.status = 'accepted'
               and ((c.requester_id = p_a and c.recipient_id = p_b)
                 or (c.recipient_id = p_a and c.requester_id = p_b))
        )
        or exists (
            select 1 from public.sits s
             where (s.family_member_id = p_a
                    and (s.caregiver_member_id = p_b or s.co_parent_member_id = p_b))
                or (s.caregiver_member_id = p_a
                    and (s.family_member_id = p_b or s.co_parent_member_id = p_b))
                or (s.co_parent_member_id = p_a
                    and (s.family_member_id = p_b or s.caregiver_member_id = p_b))
        )
        or exists (
            select 1 from public.household_members h1
             join public.household_members h2
               on h2.household_id = h1.household_id
             where h1.member_id = p_a and h2.member_id = p_b
        )
    );
$$;

revoke execute on function public.has_message_relationship(uuid, uuid) from public, anon;
grant execute on function public.has_message_relationship(uuid, uuid) to authenticated, service_role;

drop policy if exists "conversations_insert_own" on public.conversations;
drop policy if exists "conversations_insert_relationship" on public.conversations;
create policy "conversations_insert_relationship" on public.conversations
    for insert to public
    with check (
        (participant_1 = auth.uid() or participant_2 = auth.uid())
        and public.has_message_relationship(participant_1, participant_2)
    );

-- The definer RPC is the second door into the same table and gets
-- the same check inside (re-issued from the baseline text; the only
-- change is the relationship gate before the insert).
create or replace function public.get_or_create_conversation(other_member_id uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  my_id uuid := auth.uid();
  p1 uuid;
  p2 uuid;
  conv_id uuid;
begin
  if my_id is null then
    raise exception 'Unauthorized';
  end if;

  if other_member_id = my_id then
    raise exception 'Cannot message yourself';
  end if;

  -- Order participants consistently (smaller UUID first)
  if my_id < other_member_id then
    p1 := my_id;
    p2 := other_member_id;
  else
    p1 := other_member_id;
    p2 := my_id;
  end if;

  -- Try to find existing conversation
  select id into conv_id
  from conversations
  where participant_1 = p1 and participant_2 = p2;

  -- Create if not exists — Build #1 (G-A): only across a real
  -- relationship (accepted connection, shared booking, or shared
  -- household). An existing conversation is returned as before:
  -- the gate governs opening a NEW one, never continuing one.
  if conv_id is null then
    if not public.has_message_relationship(my_id, other_member_id) then
      raise exception 'You can only message people you are connected with on Opeari';
    end if;
    insert into conversations (participant_1, participant_2)
    values (p1, p2)
    returning id into conv_id;
  end if;

  return conv_id;
end;
$function$;

revoke execute on function public.get_or_create_conversation(uuid) from public, anon;
grant execute on function public.get_or_create_conversation(uuid) to authenticated;

-- ── 6 ── Invite-claim binding ──────────────────────────────────────
-- claim_event_invites re-issued from the Batch 1 version (which
-- itself carried Wave 1's ages-only body) with ONE behavioral
-- change: the bare-token lane is gone. Before, presenting a token
-- claimed the invite no matter whose hands the link had passed
-- through — the token was a bearer credential (round 3, Fix First
-- 9). After: the token still finds the preview (that is
-- get_event_invite_preview's job, unchanged), but CLAIMING requires
-- what the no-token path always required — the claimer's member
-- email or phone digits match the invite's contact.
--
-- Fail-soft signal: when a token is presented and a live invite
-- carries it but its contact matches someone else, the function
-- returns -1 (nothing claimed, nothing raised) so the landing page
-- can say plainly "this invite was sent to a different email or
-- phone number." 0 keeps its meaning (nothing to claim), positive
-- counts keep theirs.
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
  v_token record;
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
      -- BUILD #1: contact match is now the ONLY lane — a presented
      -- token no longer substitutes for it.
      and (
        lower(btrim(contact)) = lower(me.email)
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

  -- BUILD #1: the fail-soft mismatch signal. Nothing was claimed
  -- for the presented token, and a live invite carries it — its
  -- contact belongs to someone else.
  if claimed_count = 0 and p_token is not null then
    select ei.status, ei.expires_at into v_token
      from public.event_invites ei
     where ei.token = p_token;
    if found and v_token.status in ('pending', 'sent')
       and (v_token.expires_at is null or v_token.expires_at > now()) then
      return -1;
    end if;
  end if;

  return claimed_count;
end;
$$;

grant execute on function public.claim_event_invites(text) to authenticated;

-- ── 7 ── Household-invite accept writes an approval ────────────────
-- accept_household_invite re-issued from Build #30 with ONE added
-- step (marked BUILD #1): the accepter's approval is recorded, so
-- the allowlist (§1) names every path a member legitimately
-- arrived by. The invitee is always an existing member in this
-- flow (household_invites.invited_member_id references members),
-- so this is completeness, not a new door.
create or replace function public.accept_household_invite(p_invite_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
    v_invite public.household_invites%rowtype;
    v_accepter_name text;
begin
    if auth.uid() is null then
        raise exception 'not signed in';
    end if;
    select * into v_invite from public.household_invites where id = p_invite_id;
    if not found
       or v_invite.invited_member_id <> auth.uid()
       or v_invite.status <> 'pending' then
        raise exception 'no pending household invite for you';
    end if;

    insert into public.household_members
        (household_id, member_id, role_in_household, is_admin)
    values
        (v_invite.household_id, auth.uid(), 'parent', false)
    on conflict (household_id, member_id) do nothing;

    update public.household_invites
       set status = 'accepted', responded_at = now()
     where id = p_invite_id;

    select case
             when nullif(btrim(m.first_name), '') is not null
                  and nullif(btrim(m.last_name), '') is not null
               then btrim(m.first_name) || ' ' || left(btrim(m.last_name), 1) || '.'
             when nullif(btrim(m.first_name), '') is not null
               then btrim(m.first_name)
             else 'A member'
           end
      into v_accepter_name
      from public.members m
     where m.id = auth.uid();

    insert into public.notifications
        (user_id, from_user_id, type, title, body, link)
    values (
        v_invite.invited_by,
        auth.uid(),
        'village_update',
        'Joined your household',
        coalesce(v_accepter_name, 'A member')
            || ' joined your household on Opeari.',
        '/connections'
    );

    -- BUILD #1: record the approval this arrival represents.
    insert into public.member_approvals
        (email, auth_user_id, source, source_ref, created_by)
    select m.email, auth.uid(), 'household_invite', v_invite.id,
           'accept_household_invite'
      from public.members m
     where m.id = auth.uid()
       and m.email is not null and btrim(m.email) <> ''
    on conflict (lower(email)) do nothing;

    return v_invite.household_id;
end;
$$;
revoke execute on function public.accept_household_invite(uuid) from public, anon;
grant execute on function public.accept_household_invite(uuid) to authenticated;

-- ── 8 ── Lane B endorsement notification ───────────────────────────
-- A referral endorsement about a non-member (recipient_id NULL,
-- recipient_email set) used to tell its subject NOTHING — the words
-- sat waiting to attach on signup, unread by the person they were
-- about (delta audit Area 6). Now the insert itself queues one
-- notification email through Opeari's own pipe: the
-- send-endorsement-email Netlify function, reached by pg_net with
-- an internal secret from private_config — the build #41 / Wave 2
-- pattern exactly, warn-and-skip when unconfigured, and the stamp
-- makes it one email per endorsement.
alter table public.endorsements
    add column if not exists notification_email_sent_at timestamptz;

create or replace function public.fire_endorsement_email()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
declare
    v_url text;
    v_secret text;
begin
    select value into v_url from public.private_config where key = 'endorsement_email_function_url';
    select value into v_secret from public.private_config where key = 'endorsement_email_secret';
    if v_url is null or v_secret is null then
        raise warning 'build1: endorsement email config missing - skipping send for endorsement %', new.id;
        return new;
    end if;
    perform net.http_post(
        url := v_url,
        body := jsonb_build_object('endorsementId', new.id),
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-internal-secret', v_secret
        ),
        timeout_milliseconds := 15000
    );
    return new;
exception when others then
    -- A failed email hook must never block the endorsement itself.
    raise warning 'build1: endorsement email hook failed for endorsement %: %', new.id, sqlerrm;
    return new;
end;
$$;

drop trigger if exists endorsements_notify_email_trigger on public.endorsements;
create trigger endorsements_notify_email_trigger
    after insert on public.endorsements
    for each row
    when (new.recipient_id is null
          and new.recipient_email is not null
          and btrim(new.recipient_email) <> ''
          and new.notification_email_sent_at is null)
    execute function public.fire_endorsement_email();
