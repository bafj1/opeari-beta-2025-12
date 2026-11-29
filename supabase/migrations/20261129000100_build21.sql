-- Build #21 (2026-11-29): round-5 fixes — data layer.
-- Additive only: one new column, one widened CHECK, one new policy,
-- two new SECURITY DEFINER functions. No existing rows are modified.

-- 1) When an update actually happened, distinct from when it was
--    posted (a meal eaten at 1 PM can be logged at 3 PM honestly).
--    Display falls back to created_at when this is null.
alter table public.sit_updates
    add column if not exists occurred_at timestamp with time zone;

-- 2) Diaper joins the update taxonomy (Wet / Dry / BM ride in the
--    update body, so the kind list stays small and clean).
alter table public.sit_updates
    drop constraint if exists sit_updates_kind_check;
alter table public.sit_updates
    add constraint sit_updates_kind_check
    check (kind = any (array['arrival','photo','meal','nap','activity','note','summary','diaper']));

-- 3) A caregiver can edit her OWN updates after posting (typos and
--    phone autocorrect are real). Authorship is the whole rule.
drop policy if exists "Authors can edit their own updates" on public.sit_updates;
create policy "Authors can edit their own updates"
    on public.sit_updates
    for update
    using (auth.uid() = author_member_id)
    with check (auth.uid() = author_member_id);

-- 4) Share a booking — including a completed one — with a family or
--    partner connection after the fact. sits UPDATE RLS is
--    caregiver-only, so sharing goes through this definer function:
--    the caller must already be on the booking, and the person being
--    added must be an accepted connection of the caller.
create or replace function public.share_care_with(p_sit_id uuid, p_member_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
    v_sit public.sits%rowtype;
begin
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
           set co_parent_member_id = p_member_id
         where id = v_sit.care_need_id;
    end if;

    return p_sit_id;
end;
$$;
revoke execute on function public.share_care_with(uuid, uuid) from public, anon;
grant execute on function public.share_care_with(uuid, uuid) to authenticated;

-- 5) Ratings aggregate for profiles. Per-session reflections stay
--    blind under the both-in-or-24h rule; an aggregate is shown only
--    once a member has 5+ completed sessions with reflections, and
--    sits RLS (participants only) means the numbers must come from a
--    definer function rather than a client query.
create or replace function public.member_rating_aggregate(p_member_id uuid)
returns table (
    caregiver_sessions integer,
    caregiver_avg numeric,
    family_sessions integer,
    family_avg numeric
)
language sql
security definer
set search_path = public
as $$
    select
        (select count(*)::int from public.sits
          where caregiver_member_id = p_member_id
            and status = 'completed' and family_stars is not null),
        (select round(avg(family_stars)::numeric, 1) from public.sits
          where caregiver_member_id = p_member_id
            and status = 'completed' and family_stars is not null),
        (select count(*)::int from public.sits
          where family_member_id = p_member_id
            and status = 'completed' and caregiver_stars is not null),
        (select round(avg(caregiver_stars)::numeric, 1) from public.sits
          where family_member_id = p_member_id
            and status = 'completed' and caregiver_stars is not null);
$$;
revoke execute on function public.member_rating_aggregate(uuid) from public, anon;
grant execute on function public.member_rating_aggregate(uuid) to authenticated;
