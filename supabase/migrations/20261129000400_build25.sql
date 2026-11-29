-- Build #25 (2026-11-29): share_care_with now TELLS the person.
-- The build #21 version set the co-parent silently — someone shared
-- into completed care was never notified it had happened. Same
-- function, same guards, plus one in-app notification for the person
-- being shared with. Type reuses the existing 'village_update' (the
-- type every other care-event notice uses — Care confirmed, Request
-- declined, care updates, summary ready), so the notifications CHECK
-- constraint is untouched. In-app only; no email in this build.

create or replace function public.share_care_with(p_sit_id uuid, p_member_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
    v_sit public.sits%rowtype;
    v_sharer_name text;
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
revoke execute on function public.share_care_with(uuid, uuid) from public, anon;
grant execute on function public.share_care_with(uuid, uuid) to authenticated;
