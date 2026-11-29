-- Build #30 (2026-11-29): sharing care now reaches the other parent
-- by EMAIL as well as in-app, and the email doubles as the doorway
-- into the shared family record. When a creator shares a request
-- with someone who is NOT in their household, the share moment also
-- writes a pending household invite; the email carries a "join the
-- household" section whose button lands on /household-invite, and
-- only the invitee's own Accept tap adds them — nothing here ever
-- adds a person to a household automatically.
--
-- The email send itself stays client-side (the send-notification-email
-- function requires a user JWT since build #27, so a definer RPC
-- cannot send it); this migration is only the invite state machine:
-- the table, its read policy, and the three definer RPCs.

-- 1 ── The invite rows. household_name is a SNAPSHOT taken at invite
-- time: the households SELECT policy admits members only, so an
-- invitee could not read the household's name before joining — the
-- confirm page renders from this row alone.
create table if not exists public.household_invites (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null references public.households(id) on delete cascade,
    household_name text,
    invited_member_id uuid not null references public.members(id) on delete cascade,
    invited_by uuid not null references public.members(id) on delete cascade,
    status text not null default 'pending'
        check (status in ('pending', 'accepted', 'declined')),
    created_at timestamptz not null default now(),
    responded_at timestamptz
);

-- One live invite per household + person: re-sharing refreshes the
-- same pending row instead of stacking duplicates.
create unique index if not exists household_invites_pending_unique
    on public.household_invites (household_id, invited_member_id)
    where status = 'pending';
create index if not exists household_invites_invitee_idx
    on public.household_invites (invited_member_id, status);

alter table public.household_invites enable row level security;

-- Readable by the two people the invite concerns, nobody else. There
-- are deliberately NO insert/update/delete policies: every write runs
-- through the SECURITY DEFINER RPCs below, which validate the caller.
drop policy if exists "Household invites readable by inviter and invitee" on public.household_invites;
create policy "Household invites readable by inviter and invitee"
    on public.household_invites
    for select
    to authenticated
    using (invited_by = auth.uid() or invited_member_id = auth.uid());

-- 2 ── Offer an invite at share time. Called by the sharing client
-- right after a share lands; returns the household (id + name) when
-- an invite is pending for the invitee afterwards, and NOTHING when
-- there is nothing to promote: the caller has no household, the
-- invitee is the caller, or the invitee already belongs to the
-- household (Christian's case — his share email carries no family
-- section at all). Idempotent: a second share while one is pending
-- returns the same household without writing a second row.
create or replace function public.invite_to_household(p_invited_member_id uuid)
returns table (household_id uuid, household_name text)
language plpgsql
security definer
set search_path = public
as $$
declare
    v_household public.households%rowtype;
begin
    if auth.uid() is null then
        raise exception 'not signed in';
    end if;
    if p_invited_member_id is null or p_invited_member_id = auth.uid() then
        return;
    end if;

    -- The caller's own household (oldest membership wins — the
    -- original household, as in fetchMyHouseholds).
    select h.* into v_household
      from public.households h
      join public.household_members hm on hm.household_id = h.id
     where hm.member_id = auth.uid()
     order by hm.joined_at asc
     limit 1;
    if not found then
        return;
    end if;

    -- Already family: nothing to invite them to.
    if exists (
        select 1 from public.household_members hmem
         where hmem.household_id = v_household.id
           and hmem.member_id = p_invited_member_id
    ) then
        return;
    end if;

    if not exists (
        select 1 from public.household_invites hinv
         where hinv.household_id = v_household.id
           and hinv.invited_member_id = p_invited_member_id
           and hinv.status = 'pending'
    ) then
        insert into public.household_invites
            (household_id, household_name, invited_member_id, invited_by)
        values
            (v_household.id, v_household.display_name, p_invited_member_id, auth.uid());
    end if;

    return query select v_household.id, v_household.display_name;
end;
$$;
revoke execute on function public.invite_to_household(uuid) from public, anon;
grant execute on function public.invite_to_household(uuid) to authenticated;

-- 3 ── Accept. ONLY the invitee can accept, ONLY a pending invite,
-- and accepting is the single moment a household gains a member from
-- this flow. The inviter hears about it in-app; a decline (step 4)
-- stays silent.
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

    return v_invite.household_id;
end;
$$;
revoke execute on function public.accept_household_invite(uuid) from public, anon;
grant execute on function public.accept_household_invite(uuid) to authenticated;

-- 4 ── Decline ("No thanks"). Same caller discipline as accept; no
-- notification — the inviter simply keeps sharing per-request.
create or replace function public.decline_household_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
    if auth.uid() is null then
        raise exception 'not signed in';
    end if;
    update public.household_invites
       set status = 'declined', responded_at = now()
     where id = p_invite_id
       and invited_member_id = auth.uid()
       and status = 'pending';
    if not found then
        raise exception 'no pending household invite for you';
    end if;
end;
$$;
revoke execute on function public.decline_household_invite(uuid) from public, anon;
grant execute on function public.decline_household_invite(uuid) to authenticated;
