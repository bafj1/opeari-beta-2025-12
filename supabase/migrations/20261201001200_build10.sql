-- Build #10 (2026-12-01): co-parent parity at the data layer.
--
-- Two defects, both in how the wave-2 / build-#29 RPCs treat the
-- co-parent slot:
--
-- 1. BE-M3 (delta audit): cancel_care_booking, report_care_no_show
--    and confirm_care verified that the caller is the SIT's
--    co-parent, then read the access level off the NEED — whose
--    co-parent can be a DIFFERENT person (the two slots are written
--    independently: the editor can re-share the need after the
--    booking exists). A co-parent could inherit a stranger's 'full'
--    or lose their own level. Now the level is read only when the
--    need's co-parent IS the caller. A booking with no linked need
--    keeps the pre-#29 default ('full'); a sit co-parent the need
--    does not name gets 'view' — they are on the booking and see
--    everything, but commitment actions belong to the level that
--    names them.
--
-- 2. Silent cancellations: when a CO-PARENT cancelled or noted a
--    no-show, the notification loop told only the caregiver — the
--    booking's owner was never told their own booking changed. And
--    when the family member cancelled, the co-parent heard nothing
--    either. Now a cancel / no-show tells EVERYONE else on the
--    booking: all three participants minus the actor. (The
--    cancellation email function learns the same rule in this
--    build's client-side companion change.)
--
-- Everything else about the three functions is carried over
-- unchanged: the status guards, the protected-column bypass flag,
-- the first-report-sticks rule, the caregiver path.

-- ── 1 ── cancel_care_booking ─────────────────────────────────────
create or replace function public.cancel_care_booking(
    p_sit_id uuid, p_note text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_sit public.sits%rowtype;
    v_access text;
    v_name text;
    v_when text;
    v_note text;
    v_recipient uuid;
    v_recipients uuid[];
begin
    select * into v_sit from public.sits where id = p_sit_id;
    if not found then
        raise exception 'care session not found';
    end if;
    if v_sit.status <> 'confirmed' then
        raise exception 'only a confirmed booking can be cancelled';
    end if;

    if auth.uid() = v_sit.caregiver_member_id
       or auth.uid() = v_sit.family_member_id then
        null; -- a principal on the booking
    elsif v_sit.co_parent_member_id is not null
          and auth.uid() = v_sit.co_parent_member_id then
        -- Build #10: the level counts only when it names THIS
        -- co-parent (the need's co-parent is the caller). A booking
        -- with no linked need keeps the historical 'full' default.
        v_access := case
            when v_sit.care_need_id is null then 'full'
            when exists (
                select 1 from public.care_needs cn
                 where cn.id = v_sit.care_need_id
                   and cn.co_parent_member_id = auth.uid()
            ) then (
                select cn.co_parent_access
                  from public.care_needs cn
                 where cn.id = v_sit.care_need_id
            )
            else 'view'
        end;
        if v_access <> 'full' then
            raise exception 'your access level does not include cancelling this care';
        end if;
    else
        raise exception 'only someone on this care can cancel it';
    end if;

    v_note := nullif(btrim(coalesce(p_note, '')), '');

    -- §6's column guard lets this RPC — and only RPCs that raise
    -- this transaction-local flag — move the cancellation fields.
    perform set_config('opeari.sits_protected_bypass', '1', true);

    update public.sits
       set status = 'cancelled',
           cancelled_by = auth.uid(),
           cancelled_at = now(),
           cancellation_note = v_note,
           updated_at = now()
     where id = p_sit_id;

    -- Build #10: everyone else on the booking is told — a caregiver
    -- cancelling tells both parents (as before); a parent cancelling
    -- tells the caregiver AND the other parent, who previously heard
    -- nothing when their co-parent acted for the family.
    v_name := coalesce(public.wave2_member_label(auth.uid()), 'Someone on this care');
    v_when := to_char(v_sit.sit_date, 'Dy, Mon FMDD');
    v_recipients := array[v_sit.family_member_id, v_sit.co_parent_member_id, v_sit.caregiver_member_id];
    foreach v_recipient in array v_recipients loop
        if v_recipient is not null and v_recipient <> auth.uid() then
            insert into public.notifications
                (user_id, from_user_id, type, title, body, care_need_id, link)
            values (
                v_recipient,
                auth.uid(),
                'village_update',
                'Care cancelled',
                v_name || ' cancelled the care on ' || v_when || '.'
                    || coalesce(' Their note: "' || v_note || '"', ''),
                v_sit.care_need_id,
                '/sits/' || p_sit_id::text
            );
        end if;
    end loop;
end;
$$;
revoke execute on function public.cancel_care_booking(uuid, text) from public, anon;
grant execute on function public.cancel_care_booking(uuid, text) to authenticated;

-- ── 2 ── report_care_no_show ─────────────────────────────────────
create or replace function public.report_care_no_show(
    p_sit_id uuid
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_sit public.sits%rowtype;
    v_access text;
    v_name text;
    v_when text;
    v_recipient uuid;
    v_recipients uuid[];
begin
    select * into v_sit from public.sits where id = p_sit_id;
    if not found then
        raise exception 'care session not found';
    end if;

    if auth.uid() = v_sit.caregiver_member_id
       or auth.uid() = v_sit.family_member_id then
        null; -- a principal on the booking
    elsif v_sit.co_parent_member_id is not null
          and auth.uid() = v_sit.co_parent_member_id then
        -- Build #10: same person-matched level rule as cancel.
        v_access := case
            when v_sit.care_need_id is null then 'full'
            when exists (
                select 1 from public.care_needs cn
                 where cn.id = v_sit.care_need_id
                   and cn.co_parent_member_id = auth.uid()
            ) then (
                select cn.co_parent_access
                  from public.care_needs cn
                 where cn.id = v_sit.care_need_id
            )
            else 'view'
        end;
        if v_access <> 'full' then
            raise exception 'your access level does not include reporting this';
        end if;
    else
        raise exception 'only someone on this care can report a no-show';
    end if;

    if v_sit.no_show_reported_at is not null then
        return; -- already recorded — the first report stands
    end if;
    if v_sit.status <> 'confirmed' or v_sit.arrived_at is not null then
        raise exception 'a no-show can only be noted on a booking that never started';
    end if;
    if (v_sit.sit_date + coalesce(v_sit.start_time, time '09:00'))
         > (now() at time zone 'America/Los_Angeles') then
        raise exception 'care has not started yet';
    end if;

    update public.sits
       set no_show_reported_by = auth.uid(),
           no_show_reported_at = now(),
           updated_at = now()
     where id = p_sit_id;

    -- Build #10: everyone else on the booking is told, as with a
    -- cancellation — the owner hears about a no-show note on their
    -- own booking whoever wrote it.
    v_name := coalesce(public.wave2_member_label(auth.uid()), 'Someone on this care');
    v_when := to_char(v_sit.sit_date, 'Dy, Mon FMDD');
    v_recipients := array[v_sit.family_member_id, v_sit.co_parent_member_id, v_sit.caregiver_member_id];
    foreach v_recipient in array v_recipients loop
        if v_recipient is not null and v_recipient <> auth.uid() then
            insert into public.notifications
                (user_id, from_user_id, type, title, body, care_need_id, link)
            values (
                v_recipient,
                auth.uid(),
                'village_update',
                'No-show noted',
                v_name || ' noted that care on ' || v_when
                    || ' did not start as planned. The note stays on the booking record.',
                v_sit.care_need_id,
                '/sits/' || p_sit_id::text
            );
        end if;
    end loop;
end;
$$;
revoke execute on function public.report_care_no_show(uuid) from public, anon;
grant execute on function public.report_care_no_show(uuid) to authenticated;

-- ── 3 ── confirm_care ────────────────────────────────────────────
-- Build #29's gate, with the same person-matched level rule: the
-- co-parent's confirm counts only at 'full' UNDER THEIR OWN share.
create or replace function public.confirm_care(p_sit_id uuid) returns void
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

    update public.sits set family_confirmed_at = now()
      where id = p_sit_id
        and (family_member_id = auth.uid()
             or (co_parent_member_id = auth.uid() and v_access = 'full'));
    update public.sits set caregiver_confirmed_at = now()
      where id = p_sit_id and caregiver_member_id = auth.uid();
end $$;
revoke execute on function public.confirm_care(uuid) from public, anon;
grant execute on function public.confirm_care(uuid) to authenticated;
