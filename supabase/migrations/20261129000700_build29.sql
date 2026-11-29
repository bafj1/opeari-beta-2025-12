-- Build #29 (2026-11-29): the CREATOR chooses what a share lets the
-- other parent do. Three levels on the share itself, stored on the
-- request (care_needs.co_parent_access):
--   'view' — the posting, the care page, live updates, the summary
--            (build #28's read mode; the floor, and the default).
--   'edit' — view + change the request's details (times, notes, care
--            details) and send the request to more people.
--   'full' — edit + the commitment actions: dismiss/restore a
--            sitter's interest, confirm care, cancel the request.
-- Enforcement lives here, at the data layer (the build #27 standard):
-- RLS policies for UPDATE / DELETE / interest writes / request sends,
-- a column guard so a co-parent can never rewrite the share itself,
-- and a gate inside confirm_care. UI hiding is only the surface.

-- 1 ── The level column. Existing rows take the default ('view'), so
-- today's real request keeps view-only until its creator changes it
-- in the app — no row is hand-edited by this migration.
alter table public.care_needs
    add column if not exists co_parent_access text not null default 'view';

do $$
begin
    if not exists (
        select 1 from pg_constraint
        where conname = 'care_needs_co_parent_access_check'
          and conrelid = 'public.care_needs'::regclass
    ) then
        alter table public.care_needs
            add constraint care_needs_co_parent_access_check
            check (co_parent_access in ('view', 'edit', 'full'));
    end if;
end $$;

-- 2 ── Cross-table access test for the policies that cannot see the
-- need row directly (interest_requests, notifications). SECURITY
-- DEFINER so the answer never depends on whether the caller may
-- SELECT the need (a sitter expressing interest usually cannot).
-- Returns 'owner' for the creator, the stored level for the
-- co-parent, NULL for everyone else.
create or replace function public.care_need_access(p_need_id uuid, p_member_id uuid)
returns text
language sql
security definer
set search_path = public
stable
as $$
    select case
             when cn.member_id = p_member_id then 'owner'
             when cn.co_parent_member_id = p_member_id then cn.co_parent_access
             else null
           end
      from public.care_needs cn
     where cn.id = p_need_id;
$$;
revoke execute on function public.care_need_access(uuid, uuid) from public, anon;
grant execute on function public.care_need_access(uuid, uuid) to authenticated;

-- 3 ── care_needs UPDATE: the co-parent may write the request's
-- details at 'edit' or 'full'. (The creator's own policies are
-- untouched.) The WITH CHECK reads the post-trigger row — the guard
-- in step 5 has already pinned the share columns — so a co-parent
-- cannot pass the check by rewriting their own level in the same
-- statement.
drop policy if exists "Co-parent can update shared care needs" on public.care_needs;
create policy "Co-parent can update shared care needs"
    on public.care_needs
    for update
    to authenticated
    using (
        auth.uid() = co_parent_member_id
        and co_parent_access in ('edit', 'full')
    )
    with check (
        auth.uid() = co_parent_member_id
        and co_parent_access in ('edit', 'full')
    );

-- 4 ── care_needs DELETE (cancelling a request is a hard delete of
-- the row): creator-only until now; a 'full' co-parent may cancel.
drop policy if exists "Co-parent with full access can delete shared care needs" on public.care_needs;
create policy "Co-parent with full access can delete shared care needs"
    on public.care_needs
    for delete
    to authenticated
    using (
        auth.uid() = co_parent_member_id
        and co_parent_access = 'full'
    );

-- 5 ── The share itself is the creator's to give: on any UPDATE by
-- the co-parent, the ownership and share columns are pinned to their
-- previous values, whatever the statement tried to write. Only the
-- co-parent is pinned — the creator edits freely, and definer RPCs
-- (share_care_with, fulfill_care_need) run for callers who are not
-- the need's co-parent, so their writes pass through untouched.
create or replace function public.guard_care_need_share_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if auth.uid() is not null
       and old.co_parent_member_id is not null
       and auth.uid() = old.co_parent_member_id
       and auth.uid() <> old.member_id then
        new.member_id := old.member_id;
        new.co_parent_member_id := old.co_parent_member_id;
        new.co_parent_access := old.co_parent_access;
    end if;
    return new;
end;
$$;
drop trigger if exists care_needs_guard_share_columns on public.care_needs;
create trigger care_needs_guard_share_columns
    before update on public.care_needs
    for each row execute function public.guard_care_need_share_columns();

-- 6 ── interest_requests UPDATE: dismissing or restoring a sitter's
-- interest is the family's "no" — a commitment action, 'full' only.
-- (The creator's "Family updates interests" policy and the sitter's
-- own-row policies are untouched.)
drop policy if exists "Co-parent with full access updates interests for shared request" on public.interest_requests;
create policy "Co-parent with full access updates interests for shared request"
    on public.interest_requests
    for update
    to authenticated
    using (
        public.care_need_access(interest_requests.request_id, auth.uid()) = 'full'
    )
    with check (
        public.care_need_access(interest_requests.request_id, auth.uid()) = 'full'
    );

-- 6b ── Found while proving step 6: the app's Dismiss writes status
-- 'dismissed' (round 3), but the live CHECK constraint only allows
-- pending/accepted/declined — so EVERY dismiss, the creator's
-- included, has been silently rejected by the database since round 3
-- (the client swallows the error and refetches). Widen the
-- constraint so the commitment action this build gates can actually
-- happen.
alter table public.interest_requests
    drop constraint if exists interest_status_check;
alter table public.interest_requests
    add constraint interest_status_check
    check (status in ('pending', 'accepted', 'declined', 'dismissed'));

-- 7 ── notifications INSERT: sending a request to a sitter is a
-- 'care_need' notification addressed to someone OTHER than the
-- need's creator. That send now requires the creator, or a co-parent
-- at 'edit'/'full'. Interest notices run the other way — addressed
-- TO the creator, from any sitter — and stay exactly as open as
-- build #27 left them, as does every other notification type.
create or replace function public.care_need_send_allowed(
    p_need_id uuid, p_sender uuid, p_recipient uuid
)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
    select exists (
        select 1
          from public.care_needs cn
         where cn.id = p_need_id
           and (
                p_recipient = cn.member_id
                or cn.member_id = p_sender
                or (cn.co_parent_member_id = p_sender
                    and cn.co_parent_access in ('edit', 'full'))
           )
    );
$$;
revoke execute on function public.care_need_send_allowed(uuid, uuid, uuid) from public, anon;
grant execute on function public.care_need_send_allowed(uuid, uuid, uuid) to authenticated;

drop policy if exists "Authenticated users can create notifications" on public.notifications;
create policy "Authenticated users can create notifications"
    on public.notifications
    for insert
    to authenticated
    with check (
        from_user_id = auth.uid()
        and (
            type <> 'care_need'
            or care_need_id is null
            or public.care_need_send_allowed(care_need_id, auth.uid(), user_id)
        )
    );

-- 8 ── confirm_care: confirming the care happened is a commitment
-- action. The creator's path is unchanged; a co-parent caller now
-- needs 'full' on the booking's request. Bookings with no linked
-- request keep the pre-#29 behaviour (no level exists to check).
create or replace function public.confirm_care(p_sit_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.sits set family_confirmed_at = now()
    where id = p_sit_id
      and (family_member_id = auth.uid()
           or (co_parent_member_id = auth.uid()
               and coalesce(
                     (select cn.co_parent_access
                        from public.care_needs cn
                       where cn.id = sits.care_need_id),
                     'full') = 'full'));
  update public.sits set caregiver_confirmed_at = now()
    where id = p_sit_id and caregiver_member_id = auth.uid();
end $$;
revoke execute on function public.confirm_care(uuid) from public, anon;
grant execute on function public.confirm_care(uuid) to authenticated;

-- 9 ── share_care_with learns the level. The two-argument form is
-- replaced by a three-argument form whose default ('view') keeps any
-- older caller working. When the booking has a linked request, the
-- level is written onto it alongside the co-parent; the notification
-- is the build #25 one, unchanged.
drop function if exists public.share_care_with(uuid, uuid);
create or replace function public.share_care_with(
    p_sit_id uuid, p_member_id uuid, p_access text default 'view'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
    v_sit public.sits%rowtype;
    v_sharer_name text;
begin
    if p_access is null or p_access not in ('view', 'edit', 'full') then
        raise exception 'unknown access level';
    end if;
    select * into v_sit from public.sits where id = p_sit_id;
    if not found then
        raise exception 'care session not found';
    end if;
    if auth.uid() is null
       or (auth.uid() <> v_sit.family_member_id
           and auth.uid() <> v_sit.caregiver_member_id
           and (v_sit.co_parent_member_id is null or auth.uid() <> v_sit.co_parent_member_id)) then
        raise exception 'only someone on this care can share it';
    end if;
    if p_member_id = v_sit.family_member_id or p_member_id = v_sit.caregiver_member_id then
        raise exception 'that person is already on this care';
    end if;
    if not exists (
        select 1 from public.connections c
        where c.status = 'accepted'
          and ((c.requester_id = auth.uid() and c.recipient_id = p_member_id)
            or (c.recipient_id = auth.uid() and c.requester_id = p_member_id))
    ) then
        raise exception 'you can only share care with your connections';
    end if;

    update public.sits
       set co_parent_member_id = p_member_id, updated_at = now()
     where id = p_sit_id;

    if v_sit.care_need_id is not null then
        update public.care_needs
           set co_parent_member_id = p_member_id,
               co_parent_access = p_access
         where id = v_sit.care_need_id;
    end if;

    -- Notify the person being shared with — but only when this share
    -- actually adds them (re-sharing the current co-parent stays a
    -- silent no-op, exactly as before, so no duplicate notices).
    if v_sit.co_parent_member_id is distinct from p_member_id then
        select case
                 when nullif(btrim(m.first_name), '') is not null
                      and nullif(btrim(m.last_name), '') is not null
                   then btrim(m.first_name) || ' ' || left(btrim(m.last_name), 1) || '.'
                 when nullif(btrim(m.first_name), '') is not null
                   then btrim(m.first_name)
                 else 'A member'
               end
          into v_sharer_name
          from public.members m
         where m.id = auth.uid();

        insert into public.notifications
            (user_id, from_user_id, type, title, body, care_need_id, link)
        values (
            p_member_id,
            auth.uid(),
            'village_update',
            'Care shared with you',
            coalesce(v_sharer_name, 'A member')
                || ' shared the care from '
                || to_char(v_sit.sit_date, 'Dy, Mon FMDD')
                || ' with you.',
            v_sit.care_need_id,
            '/sits/' || p_sit_id::text
        );
    end if;

    return p_sit_id;
end;
$$;
revoke execute on function public.share_care_with(uuid, uuid, text) from public, anon;
grant execute on function public.share_care_with(uuid, uuid, text) to authenticated;

-- 10 ── Tell the co-parent when their level changes. AFTER UPDATE so
-- the guard in step 5 has the final word: a co-parent's attempt to
-- raise their own level is reverted before this runs and never
-- notifies. Fires only when the same person keeps the share at a
-- different level — the initial share has its own notices, and a
-- change of PERSON is a new share, not a level change.
create or replace function public.notify_co_parent_access_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_creator_name text;
    v_phrase text;
    v_when text;
begin
    if old.co_parent_member_id is null
       or new.co_parent_member_id is distinct from old.co_parent_member_id
       or new.co_parent_access is not distinct from old.co_parent_access then
        return new;
    end if;

    select case
             when nullif(btrim(m.first_name), '') is not null
                  and nullif(btrim(m.last_name), '') is not null
               then btrim(m.first_name) || ' ' || left(btrim(m.last_name), 1) || '.'
             when nullif(btrim(m.first_name), '') is not null
               then btrim(m.first_name)
             else 'A member'
           end
      into v_creator_name
      from public.members m
     where m.id = new.member_id;

    v_phrase := case new.co_parent_access
                  when 'edit' then 'you can now edit the details'
                  when 'full' then 'you now have full access'
                  else 'your access is now view only'
                end;
    v_when := case
                when new.start_date is not null
                  then 'the care on ' || to_char(new.start_date, 'Dy, Mon FMDD')
                else 'a shared care request'
              end;

    insert into public.notifications
        (user_id, from_user_id, type, title, body, care_need_id, link)
    values (
        new.co_parent_member_id,
        new.member_id,
        'village_update',
        'Your access was updated',
        coalesce(v_creator_name, 'A member')
            || ' updated your access to '
            || v_when
            || ' — '
            || v_phrase
            || '.',
        new.id,
        '/care-needs#need-' || new.id::text
    );
    return new;
end;
$$;
drop trigger if exists care_needs_notify_access_change on public.care_needs;
create trigger care_needs_notify_access_change
    after update on public.care_needs
    for each row execute function public.notify_co_parent_access_change();
