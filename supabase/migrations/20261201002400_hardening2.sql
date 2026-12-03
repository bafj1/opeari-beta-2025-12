-- ════════════════════════════════════════════════════════
-- 20261201002400 — Hardening batch, part 2 (2026-12-02):
-- deep-audit scope expansion (DA-06, DA-07, DA-03, DA-08,
-- DA-11). Data layer only; the client changes ride in the
-- same PR.
--
-- GRANT / POLICY CHANGES IN THIS FILE (explicit, for the
-- weekly grant-diff probe — nothing else in this file
-- touches privileges):
--   · POLICIES REPLACED on public.household_members:
--     household_members_insert DROPPED with no replacement
--     (no direct app-role inserts; adds flow through the
--     accept_household_invite definer RPC or service role);
--     household_members_delete and household_members_update
--     recreated scoped (self-leave / household-admin).
--   · POLICY REPLACED on public.endorsements:
--     endorsements_insert_guarded recreated (completed-
--     booking branch + by-email lane must be written hidden).
--   · TABLE public.household_membership_log (new): REVOKE
--     ALL from anon, authenticated.
--   · TABLE public.summary_share_links (new): REVOKE ALL
--     from anon, authenticated (no app-role policies at all).
--   · FUNCTIONS: is_household_admin(uuid) — REVOKE from
--     PUBLIC, anon; GRANT to authenticated.
--     household_first_member_admin(),
--     log_household_membership_change(),
--     guard_message_update() — REVOKE EXECUTE from PUBLIC,
--     anon, authenticated (trigger-only).
--     get_mutual_connections(uuid, uuid) — REVOKE from
--     PUBLIC, anon; GRANT to authenticated, service_role.
--     get_top_matches(uuid, text, integer) — renamed body to
--     get_top_matches_unbound (REVOKE EXECUTE from PUBLIC,
--     anon, authenticated) behind a same-signature wrapper:
--     REVOKE from PUBLIC, anon; GRANT to authenticated,
--     service_role.
--     create_summary_share(uuid), revoke_summary_share(uuid),
--     get_summary_share(uuid), summary_share_state(uuid) —
--     REVOKE from PUBLIC, anon; GRANT to authenticated,
--     service_role.
--   · DATA (not privilege): one is_admin backfill UPDATE on
--     household_members (earliest member per household);
--     share tokens copied sits → summary_share_links and the
--     sits share columns nulled.
--
-- §1  DA-06 — Household membership. The invite/accept RPCs
--     already model consent (invite_to_household +
--     accept_household_invite, definer); the table policies
--     underneath let ANY household member insert or delete
--     ANY person, and let any member UPDATE any row —
--     including flipping their own is_admin. Now:
--       · INSERT: no direct inserts for app roles at all.
--         Adds happen only through accept_household_invite
--         (the added person's own confirmation) or the
--         service role.
--       · DELETE: a member can always remove THEMSELVES
--         (leaving a household); removing someone else
--         requires the actor to be an admin of that
--         household, and admin rows themselves cannot be
--         removed through the app.
--       · UPDATE: admins of the household only (no client
--         flow updates these rows today; role/admin changes
--         are an owner act).
--       · Ownership: nothing in the schema ever set
--         is_admin, so each household's earliest-joined
--         member (the codebase's own "original member"
--         convention) is flagged admin — one per household.
--       · Audit trail: household_membership_log records
--         every add and remove (actor = auth.uid() at write
--         time; null for service-role writes), written by a
--         trigger so no path — RPC, direct, or future —
--         changes membership silently.
--
-- §2  DA-07 — Message integrity. The messages UPDATE
--     policy checks participation, not authorship, so
--     either party could rewrite the other's words (the
--     client needs the wide policy for read receipts; RLS
--     cannot distinguish columns). A trigger now can: a
--     non-author may move read state only — any change to
--     content, sender, conversation, or timestamp by a
--     non-author is rejected — and an author's own content
--     edit stamps edited_at, the marker the table already
--     carries.
--
-- §3  DA-03 — Endorsement provenance. The INSERT check
--     already required a relationship for member-to-member
--     endorsements, but its booking branch accepted a sit
--     in ANY state (a cancelled booking qualified), and the
--     by-email lane (recipient_id NULL) published the
--     moment the recipient joined, sight unseen. Now:
--       · the booking branch requires a COMPLETED booking
--         together (family / caregiver / co-parent seats);
--       · by-email endorsements must be written hidden
--         (is_visible = false). They attach on signup as
--         today, but stay private until the recipient —
--         who already has the Settings visibility toggle —
--         chooses to show theirs. Member-to-member
--         endorsements between people with a real care
--         history still publish immediately.
--
-- §4  DA-08 — RPC oracles. get_mutual_connections took
--     any pair from any caller, including anonymous.
--     get_top_matches computed from any member's need and
--     ZIP. Both now bind to the caller: mutuals require
--     the caller to be one of the two members; top matches
--     require the caller to be the subject. EXECUTE is
--     revoked from anon/PUBLIC on both.
--
-- §5  DA-11 — The summary share token leaves the sits
--     row. It sat in plaintext on a row every participant
--     can select, so the caregiver held the family's guest
--     link for its whole 90-day life. The token now lives
--     in summary_share_links, a locked table with NO
--     app-role policies: create/revoke keep their exact
--     contracts (creator-only, same return), the family
--     reads their own link back through get_summary_share
--     (creator or co-parent seat), and the public
--     resolvers read it with the service role. Existing
--     live links move across untouched — same token, same
--     expiry — and the sits columns are nulled so no
--     client can read a token off the row again.
-- ════════════════════════════════════════════════════════

-- ── §1 ── Household membership (DA-06) ───────────────────
-- One admin per household: the earliest-joined member.
update public.household_members hm
   set is_admin = true
 where hm.joined_at = (
       select min(h2.joined_at)
         from public.household_members h2
        where h2.household_id = hm.household_id
       )
   and not exists (
       select 1 from public.household_members a
        where a.household_id = hm.household_id and a.is_admin
       );

-- Is the caller an admin of this household? (Definer: the
-- DELETE/UPDATE policies must see rows the caller's own
-- SELECT policy may not show them in every seat.)
create or replace function public.is_household_admin(p_household_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select exists (
        select 1 from public.household_members
         where household_id = p_household_id
           and member_id = auth.uid()
           and is_admin
    );
$$;
revoke execute on function public.is_household_admin(uuid) from public, anon;
grant execute on function public.is_household_admin(uuid) to authenticated;

drop policy if exists household_members_insert on public.household_members;
-- No replacement INSERT policy: with RLS on and no INSERT
-- policy, app roles cannot insert at all. The consent path
-- (accept_household_invite, security definer) and the
-- service role are unaffected.

drop policy if exists household_members_delete on public.household_members;
create policy household_members_delete on public.household_members
    for delete
    using (
        member_id = auth.uid()
        or (public.is_household_admin(household_id) and not is_admin)
    );

drop policy if exists household_members_update on public.household_members;
create policy household_members_update on public.household_members
    for update
    using (public.is_household_admin(household_id))
    with check (public.is_household_admin(household_id));

-- Households created after this migration: the first
-- member in is the admin (later members join as non-admins
-- through the invite/accept path).
create or replace function public.household_first_member_admin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if not exists (
        select 1 from public.household_members
         where household_id = new.household_id and is_admin
    ) then
        new.is_admin := true;
    end if;
    return new;
end;
$$;
revoke execute on function public.household_first_member_admin() from public, anon, authenticated;

drop trigger if exists household_members_first_admin on public.household_members;
create trigger household_members_first_admin
    before insert on public.household_members
    for each row
    execute function public.household_first_member_admin();

-- The audit trail.
create table if not exists public.household_membership_log (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null,
    member_id uuid not null,
    action text not null check (action in ('added', 'removed')),
    actor_id uuid,
    created_at timestamptz not null default now()
);
alter table public.household_membership_log enable row level security;
revoke all on table public.household_membership_log from anon, authenticated;

comment on table public.household_membership_log is
    'DA-06: every household membership change, whoever made it — added/removed, the member affected, and the actor (auth.uid() at write time; null for service-role writes). Written only by the household_members audit trigger; read by the operator in SQL.';

create or replace function public.log_household_membership_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if tg_op = 'INSERT' then
        insert into public.household_membership_log (household_id, member_id, action, actor_id)
        values (new.household_id, new.member_id, 'added', auth.uid());
        return new;
    elsif tg_op = 'DELETE' then
        insert into public.household_membership_log (household_id, member_id, action, actor_id)
        values (old.household_id, old.member_id, 'removed', auth.uid());
        return old;
    end if;
    return null;
end;
$$;
revoke execute on function public.log_household_membership_change() from public, anon, authenticated;

drop trigger if exists household_members_audit on public.household_members;
create trigger household_members_audit
    after insert or delete on public.household_members
    for each row
    execute function public.log_household_membership_change();

-- ── §2 ── Message integrity (DA-07) ──────────────────────
create or replace function public.guard_message_update()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    -- Operator/service writes (no member caller) are out of
    -- scope for this guard.
    if auth.uid() is null then
        return new;
    end if;

    if auth.uid() <> old.sender_id then
        -- A non-author may move read state, nothing else.
        if new.content is distinct from old.content
           or new.sender_id is distinct from old.sender_id
           or new.conversation_id is distinct from old.conversation_id
           or new.created_at is distinct from old.created_at then
            raise exception 'only the author can change a message';
        end if;
        return new;
    end if;

    -- The author editing their words stamps the marker.
    if new.content is distinct from old.content then
        new.edited_at := now();
    end if;
    return new;
end;
$$;
revoke execute on function public.guard_message_update() from public, anon, authenticated;

drop trigger if exists messages_guard_update on public.messages;
create trigger messages_guard_update
    before update on public.messages
    for each row
    execute function public.guard_message_update();

-- ── §3 ── Endorsement provenance (DA-03) ─────────────────
drop policy if exists endorsements_insert_guarded on public.endorsements;
create policy endorsements_insert_guarded on public.endorsements
    for insert
    with check (
        auth.uid() is not null
        and ((endorser_id is not null) or (author_id is not null))
        and ((endorser_id is null) or (endorser_id = auth.uid()))
        and ((author_id is null) or (author_id = auth.uid()))
        and (
            -- Lane B: an endorsement written to an email
            -- address, for someone not yet a member. It must
            -- be written hidden; it attaches on signup and
            -- stays private until the recipient shows it.
            (
                recipient_id is null
                and recipient_email is not null
                and btrim(recipient_email) <> ''
                and lower(btrim(recipient_email)) <> lower(coalesce(
                    (select m.email from public.members m where m.id = auth.uid()), ''))
                and is_visible = false
            )
            or
            -- Lane A: member to member — an accepted
            -- connection, or a COMPLETED booking together.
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
                         where s.status = 'completed'
                           and ((s.family_member_id = auth.uid() and s.caregiver_member_id = endorsements.recipient_id)
                             or (s.caregiver_member_id = auth.uid() and s.family_member_id = endorsements.recipient_id)
                             or (s.co_parent_member_id = auth.uid() and s.caregiver_member_id = endorsements.recipient_id)
                             or (s.caregiver_member_id = auth.uid() and s.co_parent_member_id = endorsements.recipient_id))
                    )
                )
            )
        )
    );

-- ── §4 ── RPC oracles (DA-08) ────────────────────────────
create or replace function public.get_mutual_connections(user_a uuid, user_b uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $$
begin
    -- The caller must be one of the two members whose
    -- overlap is being counted.
    if auth.uid() is null or (auth.uid() <> user_a and auth.uid() <> user_b) then
        return null;
    end if;
    return (
        select count(*)::integer from (
            select case when requester_id = user_a then recipient_id else requester_id end as connected_to
              from public.connections
             where (requester_id = user_a or recipient_id = user_a)
               and status = 'accepted'
            intersect
            select case when requester_id = user_b then recipient_id else requester_id end as connected_to
              from public.connections
             where (requester_id = user_b or recipient_id = user_b)
               and status = 'accepted'
        ) mutual
    );
end;
$$;
revoke execute on function public.get_mutual_connections(uuid, uuid) from public, anon;
grant execute on function public.get_mutual_connections(uuid, uuid) to authenticated, service_role;

-- get_top_matches keeps its body (its results were already
-- masked and opt-in-filtered); only the caller binding and
-- grants change. The original moves behind a same-signature
-- wrapper that binds the caller to the subject — run this
-- migration once; the rename is guarded so a re-run against
-- an already-wrapped database does not rename the wrapper.
do $bind$
begin
    if exists (select 1 from pg_proc where proname = 'get_top_matches' and pronamespace = 'public'::regnamespace)
       and not exists (select 1 from pg_proc where proname = 'get_top_matches_unbound' and pronamespace = 'public'::regnamespace) then
        execute 'alter function public.get_top_matches(uuid, text, integer) rename to get_top_matches_unbound';
    end if;
end;
$bind$;

create or replace function public.get_top_matches(p_user_id uuid, p_match_filter text default 'all', p_limit integer default 10)
returns table (member_id uuid, display_name text, role text, avatar_url text, match_score integer, distance_miles numeric, availability_days text[], care_types text[])
language plpgsql
stable
security definer
set search_path = public
as $$
begin
    -- Members can only compute matches for themselves.
    if auth.uid() is null or auth.uid() <> p_user_id then
        return;
    end if;
    return query
        select * from public.get_top_matches_unbound(p_user_id, p_match_filter, p_limit);
end;
$$;
revoke execute on function public.get_top_matches(uuid, text, integer) from public, anon;
grant execute on function public.get_top_matches(uuid, text, integer) to authenticated, service_role;
revoke execute on function public.get_top_matches_unbound(uuid, text, integer) from public, anon, authenticated;

-- ── §5 ── Share token relocation (DA-11) ─────────────────
create table if not exists public.summary_share_links (
    sit_id uuid primary key references public.sits(id) on delete cascade,
    token text not null unique,
    created_at timestamptz not null default now(),
    expires_at timestamptz
);
alter table public.summary_share_links enable row level security;
revoke all on table public.summary_share_links from anon, authenticated;

comment on table public.summary_share_links is
    'DA-11: summary share tokens, moved off the sits row so no booking participant can read the family''s guest link. RLS on, no app-role policies — create/revoke/get run as definer RPCs and the public resolvers use the service role.';

-- Existing live links move across untouched.
insert into public.summary_share_links (sit_id, token, created_at, expires_at)
select id, summary_share_token, coalesce(summary_share_created_at, now()), summary_share_expires_at
  from public.sits
 where summary_share_token is not null
on conflict (sit_id) do nothing;

-- And the row stops carrying the value.
update public.sits
   set summary_share_token = null,
       summary_share_created_at = null,
       summary_share_expires_at = null
 where summary_share_token is not null;

create or replace function public.create_summary_share(p_sit_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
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

  select family_member_id into owner_id
    from public.sits
   where id = p_sit_id;

  if owner_id is null then
    raise exception 'care session not found';
  end if;

  if owner_id <> me then
    raise exception 'only the parent can share this summary';
  end if;

  select token, expires_at into existing, existing_expires
    from public.summary_share_links
   where sit_id = p_sit_id;

  if existing is not null
     and (existing_expires is null or existing_expires > now()) then
    return existing;
  end if;

  new_token := encode(extensions.gen_random_bytes(32), 'hex');

  insert into public.summary_share_links (sit_id, token, created_at, expires_at)
  values (p_sit_id, new_token, now(), now() + interval '90 days')
  on conflict (sit_id) do update
     set token = excluded.token,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at;

  -- Keep the booking's updated_at honest, as the original
  -- did when it wrote the share fields onto the row (the
  -- wave-2 guard lets only flag-raising RPCs touch sits).
  perform set_config('opeari.sits_protected_bypass', '1', true);
  update public.sits set updated_at = now() where id = p_sit_id;

  return new_token;
end;
$$;
revoke execute on function public.create_summary_share(uuid) from public, anon;
grant execute on function public.create_summary_share(uuid) to authenticated, service_role;

create or replace function public.revoke_summary_share(p_sit_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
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

  delete from public.summary_share_links where sit_id = p_sit_id;

  perform set_config('opeari.sits_protected_bypass', '1', true);
  update public.sits
     set summary_share_token = null,
         summary_share_created_at = null,
         summary_share_expires_at = null,
         updated_at = now()
   where id = p_sit_id;
end;
$$;
revoke execute on function public.revoke_summary_share(uuid) from public, anon;
grant execute on function public.revoke_summary_share(uuid) to authenticated, service_role;

-- The family's read-back of their own link: the creator
-- who minted it, or the booking's co-parent (who shares
-- the family's side of the care page). Nobody else — in
-- particular not the caregiver — can ever read the value.
create or replace function public.get_summary_share(p_sit_id uuid)
returns table (token text, created_at timestamptz, expires_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  v_family uuid;
  v_coparent uuid;
begin
  if me is null then
    return;
  end if;

  select family_member_id, co_parent_member_id into v_family, v_coparent
    from public.sits
   where id = p_sit_id;

  if v_family is null or (me <> v_family and me is distinct from v_coparent) then
    return;
  end if;

  return query
    select l.token, l.created_at, l.expires_at
      from public.summary_share_links l
     where l.sit_id = p_sit_id;
end;
$$;
revoke execute on function public.get_summary_share(uuid) from public, anon;
grant execute on function public.get_summary_share(uuid) to authenticated, service_role;

-- The state of sharing, without the value: any participant
-- may learn THAT a live link exists and when it closes
-- (the care page tells the sitter the family shared the
-- summary — the recognition signal — and shows the date).
-- The token itself never leaves get_summary_share.
create or replace function public.summary_share_state(p_sit_id uuid)
returns table (expires_at timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    return;
  end if;

  if not exists (
      select 1 from public.sits s
       where s.id = p_sit_id
         and me in (s.family_member_id, s.caregiver_member_id, s.co_parent_member_id)
  ) then
    return;
  end if;

  return query
    select l.expires_at
      from public.summary_share_links l
     where l.sit_id = p_sit_id
       and (l.expires_at is null or l.expires_at > now());
end;
$$;
revoke execute on function public.summary_share_state(uuid) from public, anon;
grant execute on function public.summary_share_state(uuid) to authenticated, service_role;
