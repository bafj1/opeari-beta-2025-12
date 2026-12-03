-- ════════════════════════════════════════════════════════════
-- Spanish server notifications (2026-12-03)
-- ════════════════════════════════════════════════════════════
-- The Batch 2 care-flow notifications (migration
-- 20261202002600, sweep re-issued by the 2026-12-03 overnight
-- fix batch) were generated in SQL in English only — the
-- overnight batch said so in its own comment: "there is no ES
-- path for this surface yet." The in-app panel renders the
-- stored title/body as-is, so the language has to be chosen
-- where the row is written.
--
-- This migration adds that path, as small as it can be:
--
--   §1 · member_lang(uuid): the recipient's stored language
--        (members.preferred_language, Build #9) as 'es' or
--        'en' — the same source the notification emails read.
--        notif_when(...): the "Mon DD, HH:MI AM" stamp the
--        Batch 2 bodies use, in the recipient's language
--        ("3 de dic, 5:00 PM").
--   §2 · confirm_care_end_time and record_care_end_by_family
--        re-issued with per-recipient language branches. The
--        only changes are the notification title/body and the
--        fallback labels; every guard, stamp and state move is
--        byte-identical to the Batch 2 originals.
--   §3 · care_close_sweep re-issued from the overnight-fix
--        version (the honest finalize notice is preserved),
--        with each notice written in its recipient's language.
--        Family and co-parent recipients are resolved one by
--        one — a Spanish co-parent gets Spanish even when the
--        family principal reads English.
--
-- No schema changes, no data changes: existing notification
-- rows keep the words they were written with; only new rows
-- localize. English output is unchanged for 'en' members.
-- ════════════════════════════════════════════════════════════

-- ── §1 ── The language helpers ──────────────────────────────
create or replace function public.member_lang(p_member_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
    select coalesce(
        (select case when m.preferred_language = 'es' then 'es' else 'en' end
           from public.members m
          where m.id = p_member_id),
        'en');
$$;

revoke execute on function public.member_lang(uuid) from public, anon;
grant execute on function public.member_lang(uuid) to authenticated, service_role;

-- The Batch 2 date stamp ("Dec 3, 5:00 PM") in the reader's
-- language. English keeps the exact to_char the bodies use
-- today; Spanish renders "3 de dic, 5:00 PM" — day first, the
-- Spanish month abbreviation, the same clock time.
create or replace function public.notif_when(
    p_ts timestamptz,
    p_zone text,
    p_lang text
) returns text
language sql
immutable
as $$
    select case
        when p_lang = 'es' then
            extract(day from (p_ts at time zone p_zone))::int::text
            || ' de '
            || (array['ene','feb','mar','abr','may','jun',
                      'jul','ago','sep','oct','nov','dic'])
                 [extract(month from (p_ts at time zone p_zone))::int]
            || ', '
            || to_char(p_ts at time zone p_zone, 'FMHH:MI AM')
        else
            to_char(p_ts at time zone p_zone, 'FMMon FMDD, FMHH:MI AM')
    end;
$$;

revoke execute on function public.notif_when(timestamptz, text, text) from public, anon;
grant execute on function public.notif_when(timestamptz, text, text) to authenticated, service_role;

-- ── §2a ── confirm_care_end_time: the family answers ────────
-- Batch 2 §3, re-issued. Only the notification localizes: the
-- caregiver reads it in her stored language, and the nameless
-- fallbacks follow her language too ('A member' / no row →
-- 'La familia' in Spanish, 'The family' in English).
create or replace function public.confirm_care_end_time(
    p_sit_id uuid,
    p_adjusted_end_at timestamptz default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_sit public.sits%rowtype;
    v_access text;
    v_zone text;
    v_new_end timestamptz;
    v_name text;
    v_lang text;
begin
    select * into v_sit from public.sits where id = p_sit_id;
    if not found then
        raise exception 'care session not found';
    end if;
    if v_sit.end_confirm_state is distinct from 'pending' then
        raise exception 'there is no end time waiting for confirmation on this care';
    end if;

    if auth.uid() = v_sit.family_member_id then
        null; -- the family principal
    elsif v_sit.co_parent_member_id is not null
          and auth.uid() = v_sit.co_parent_member_id then
        v_access := case
            when v_sit.care_need_id is null then 'full'
            when exists (
                select 1 from public.care_needs cn
                 where cn.id = v_sit.care_need_id
                   and cn.co_parent_member_id = auth.uid()
            ) then coalesce(
                (select cn.co_parent_access
                   from public.care_needs cn
                  where cn.id = v_sit.care_need_id),
                'full')
            else 'view'
        end;
        if v_access <> 'full' then
            raise exception 'your access level does not include confirming the end of this care';
        end if;
    else
        raise exception 'only the family on this care can confirm its end time';
    end if;

    v_new_end := coalesce(p_adjusted_end_at, v_sit.actual_end_at);

    perform set_config('opeari.sits_protected_bypass', '1', true);

    update public.sits
       set actual_end_at = v_new_end,
           end_confirm_state = 'confirmed',
           end_confirmed_at = now(),
           end_confirmed_by = auth.uid(),
           updated_at = now()
     where id = p_sit_id;

    select public.sit_zone(f.timezone) into v_zone
      from public.members f where f.id = v_sit.family_member_id;
    v_lang := public.member_lang(v_sit.caregiver_member_id);
    v_name := coalesce(public.wave2_member_label(auth.uid()), 'The family');
    if v_lang = 'es' and v_name in ('The family', 'A member') then
        v_name := 'La familia';
    end if;

    insert into public.notifications
        (user_id, from_user_id, type, title, body, care_need_id, link)
    values (
        v_sit.caregiver_member_id,
        auth.uid(),
        'village_update',
        case when v_lang = 'es' then 'Hora de fin confirmada'
             else 'End time confirmed' end,
        case when v_lang = 'es' then
            case when p_adjusted_end_at is not null
                 then v_name || ' registró tu hora de salida como '
                      || to_char(v_new_end at time zone v_zone, 'FMHH:MI AM') || '.'
                 else v_name || ' confirmó que te fuiste a las '
                      || to_char(v_new_end at time zone v_zone, 'FMHH:MI AM') || '.'
            end
        else
            case when p_adjusted_end_at is not null
                 then v_name || ' recorded your leave time as '
                      || to_char(v_new_end at time zone v_zone, 'FMHH:MI AM') || '.'
                 else v_name || ' confirmed you left at '
                      || to_char(v_new_end at time zone v_zone, 'FMHH:MI AM') || '.'
            end
        end,
        v_sit.care_need_id,
        '/sits/' || p_sit_id::text
    );
end;
$$;

revoke execute on function public.confirm_care_end_time(uuid, timestamptz) from public, anon;
grant execute on function public.confirm_care_end_time(uuid, timestamptz) to authenticated;

-- ── §2b ── record_care_end_by_family: she never pressed it ──
-- Batch 2 §4, re-issued. Only the notification localizes.
create or replace function public.record_care_end_by_family(
    p_sit_id uuid,
    p_end_at timestamptz
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    v_sit public.sits%rowtype;
    v_access text;
    v_zone text;
    v_booked timestamptz;
    v_end timestamptz;
    v_name text;
    v_lang text;
begin
    select * into v_sit from public.sits where id = p_sit_id;
    if not found then
        raise exception 'care session not found';
    end if;
    if v_sit.care_ended_at is not null then
        raise exception 'care has already been ended for this booking';
    end if;
    if v_sit.status not in ('confirmed', 'in_progress') then
        raise exception 'this booking is no longer open';
    end if;

    if auth.uid() = v_sit.family_member_id then
        null; -- the family principal
    elsif v_sit.co_parent_member_id is not null
          and auth.uid() = v_sit.co_parent_member_id then
        v_access := case
            when v_sit.care_need_id is null then 'full'
            when exists (
                select 1 from public.care_needs cn
                 where cn.id = v_sit.care_need_id
                   and cn.co_parent_member_id = auth.uid()
            ) then coalesce(
                (select cn.co_parent_access
                   from public.care_needs cn
                  where cn.id = v_sit.care_need_id),
                'full')
            else 'view'
        end;
        if v_access <> 'full' then
            raise exception 'your access level does not include ending this care';
        end if;
    else
        raise exception 'only the family on this care can record its end';
    end if;

    v_booked := public.sit_booked_end(p_sit_id);
    if v_booked is null or now() < v_booked then
        raise exception 'care can be recorded as ended once the booked end has passed';
    end if;

    -- A leave time in the future is a typo, not a fact: the record
    -- never runs ahead of the clock.
    v_end := least(p_end_at, now());

    perform set_config('opeari.sits_protected_bypass', '1', true);

    update public.sits
       set care_ended_at = now(),
           actual_end_at = v_end,
           ended_at = coalesce(ended_at, v_end),
           end_confirm_state = 'confirmed',
           end_confirmed_at = now(),
           end_confirmed_by = auth.uid(),
           updated_at = now()
     where id = p_sit_id;

    select public.sit_zone(f.timezone) into v_zone
      from public.members f where f.id = v_sit.family_member_id;
    v_lang := public.member_lang(v_sit.caregiver_member_id);
    v_name := coalesce(public.wave2_member_label(auth.uid()), 'The family');
    if v_lang = 'es' and v_name in ('The family', 'A member') then
        v_name := 'La familia';
    end if;

    insert into public.notifications
        (user_id, from_user_id, type, title, body, care_need_id, link)
    values (
        v_sit.caregiver_member_id,
        auth.uid(),
        'village_update',
        case when v_lang = 'es' then 'La familia registró el fin del cuidado'
             else 'The family recorded the end of care' end,
        case when v_lang = 'es' then
            v_name || ' registró que el cuidado terminó a las '
                || to_char(v_end at time zone v_zone, 'FMHH:MI AM')
                || '. Todavía puedes terminar el resumen hasta el '
                || public.notif_when(now() + interval '48 hours', v_zone, v_lang) || '.'
        else
            v_name || ' recorded that care ended at '
                || to_char(v_end at time zone v_zone, 'FMHH:MI AM')
                || '. The summary can still be finished until '
                || public.notif_when(now() + interval '48 hours', v_zone, v_lang) || '.'
        end,
        v_sit.care_need_id,
        '/sits/' || p_sit_id::text
    );
end;
$$;

revoke execute on function public.record_care_end_by_family(uuid, timestamptz) from public, anon;
grant execute on function public.record_care_end_by_family(uuid, timestamptz) to authenticated;

-- ── §3 ── care_close_sweep: the timed duties, localized ─────
-- The overnight-fix version (2026-12-03), re-issued. Every
-- branch keeps its logic and its stamps; each notice is now
-- written in its recipient's stored language. The finalize
-- branch still tells the truth about the summary — in both
-- languages.
create or replace function public.care_close_sweep()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
    r record;
    v_zone text;
    v_booked timestamptz;
    v_sitter text;
    v_parent text;
    v_recipient uuid;
    v_has_summary boolean;
    v_lang text;
    v_kids text;
begin
    -- 1 · Forgotten end: care underway, the booked end 30+
    -- minutes past, no end recorded — nudge the sitter, once.
    for r in
        select s.* from public.sits s
         where s.status = 'in_progress'
           and s.care_ended_at is null
           and s.end_nudge_sent_at is null
           and public.sit_booked_end(s.id) < now() - interval '30 minutes'
    loop
        v_booked := public.sit_booked_end(r.id);
        select public.sit_zone(f.timezone) into v_zone
          from public.members f where f.id = r.family_member_id;
        v_lang := public.member_lang(r.caregiver_member_id);
        insert into public.notifications
            (user_id, type, title, body, care_need_id, link)
        values (
            r.caregiver_member_id,
            'village_update',
            case when v_lang = 'es' then 'El cuidado sigue abierto'
                 else 'Care is still open' end,
            case when v_lang = 'es' then
                'El cuidado reservado hasta las '
                    || to_char(v_booked at time zone v_zone, 'FMHH:MI AM')
                    || ' todavía aparece como abierto. Cuando te vayas, toca «Terminar el cuidado» en la página del cuidado para que la familia reciba la hora de fin correcta.'
            else
                'The care booked until ' || to_char(v_booked at time zone v_zone, 'FMHH:MI AM')
                    || ' is still showing as open. When you leave, tap End care on the care page so the family gets the right end time.'
            end,
            r.care_need_id,
            '/sits/' || r.id::text
        );
        update public.sits set end_nudge_sent_at = now() where id = r.id;
    end loop;

    -- 2 · Summary reminder: care ended a day ago, the summary is
    -- still unwritten — one reminder, a day before the window
    -- closes.
    for r in
        select s.* from public.sits s
         where s.care_ended_at is not null
           and s.status in ('confirmed', 'in_progress')
           and s.summary_reminder_sent_at is null
           and s.care_ended_at <= now() - interval '24 hours'
    loop
        select public.sit_zone(f.timezone) into v_zone
          from public.members f where f.id = r.family_member_id;
        v_lang := public.member_lang(r.caregiver_member_id);
        v_kids := coalesce(r.children_names,
                           case when v_lang = 'es' then 'este cuidado'
                                else 'this care' end);
        insert into public.notifications
            (user_id, type, title, body, care_need_id, link)
        values (
            r.caregiver_member_id,
            'village_update',
            case when v_lang = 'es' then 'Tu resumen sigue abierto'
                 else 'Your care summary is still open' end,
            case when v_lang = 'es' then
                'Te queda aproximadamente un día para terminar el resumen de '
                    || v_kids
                    || ' — el plazo cierra el '
                    || public.notif_when(r.care_ended_at + interval '48 hours', v_zone, v_lang) || '.'
            else
                'You have about a day left to finish the summary for '
                    || v_kids
                    || ' — the window closes '
                    || public.notif_when(r.care_ended_at + interval '48 hours', v_zone, v_lang) || '.'
            end,
            r.care_need_id,
            '/sits/' || r.id::text
        );
        update public.sits set summary_reminder_sent_at = now() where id = r.id;
    end loop;

    -- 3 · Auto-confirm: a pending end time the family never
    -- answered within 24 hours stands as the record, and both
    -- sides hear that it did — each in their own language.
    for r in
        select s.* from public.sits s
         where s.end_confirm_state = 'pending'
           and s.care_ended_at <= now() - interval '24 hours'
    loop
        select public.sit_zone(f.timezone) into v_zone
          from public.members f where f.id = r.family_member_id;
        v_sitter := public.wave2_member_label(r.caregiver_member_id);

        update public.sits
           set end_confirm_state = 'auto_confirmed',
               end_confirmed_at = now(),
               updated_at = now()
         where id = r.id;

        foreach v_recipient in array array[r.family_member_id, r.co_parent_member_id] loop
            if v_recipient is not null then
                v_lang := public.member_lang(v_recipient);
                insert into public.notifications
                    (user_id, type, title, body, care_need_id, link)
                values (
                    v_recipient,
                    'village_update',
                    case when v_lang = 'es' then 'Hora de fin confirmada'
                         else 'End time confirmed' end,
                    case when v_lang = 'es' then
                        (case when v_sitter is null or v_sitter = 'A member'
                              then 'Tu cuidadora' else v_sitter end)
                        || ' se fue a las '
                        || to_char(r.actual_end_at at time zone v_zone, 'FMHH:MI AM')
                        || ' — como no recibimos respuesta, esa hora queda como el registro.'
                    else
                        coalesce(v_sitter, 'Your sitter') || ' left at '
                        || to_char(r.actual_end_at at time zone v_zone, 'FMHH:MI AM')
                        || ' — since we did not hear back, that time now stands as the record.'
                    end,
                    r.care_need_id,
                    '/sits/' || r.id::text
                );
            end if;
        end loop;

        v_lang := public.member_lang(r.caregiver_member_id);
        insert into public.notifications
            (user_id, type, title, body, care_need_id, link)
        values (
            r.caregiver_member_id,
            'village_update',
            case when v_lang = 'es' then 'Hora de fin confirmada'
                 else 'End time confirmed' end,
            case when v_lang = 'es' then
                'Tu hora de salida de las '
                    || to_char(r.actual_end_at at time zone v_zone, 'FMHH:MI AM')
                    || ' queda como el registro de este cuidado.'
            else
                'Your leave time of '
                    || to_char(r.actual_end_at at time zone v_zone, 'FMHH:MI AM')
                    || ' now stands as the record for this care.'
            end,
            r.care_need_id,
            '/sits/' || r.id::text
        );
    end loop;

    -- 4 · Window close: 48 hours after care ended, the booking
    -- completes with the record it has. The need fulfills (the
    -- fulfill_care_need effect, done directly: that RPC requires
    -- an authenticated participant and the sweep is neither), the
    -- summary-email trigger fires on the transition, and both
    -- parents are told in-app — in their own language, and still
    -- truthfully: a shared summary is "ready"; when none was
    -- shared, the notice says so.
    for r in
        select s.* from public.sits s
         where s.care_ended_at is not null
           and s.status in ('confirmed', 'in_progress')
           and s.care_ended_at <= now() - interval '48 hours'
    loop
        v_sitter := public.wave2_member_label(r.caregiver_member_id);
        v_has_summary := (r.summary_text is not null and btrim(r.summary_text) <> '')
            or exists (
                select 1 from public.sit_updates u
                 where u.sit_id = r.id and u.kind = 'summary'
            );

        update public.sits
           set status = 'completed',
               updated_at = now()
         where id = r.id;

        update public.care_needs
           set status = 'filled', updated_at = now()
         where id = r.care_need_id and status = 'open';

        foreach v_recipient in array array[r.family_member_id, r.co_parent_member_id] loop
            if v_recipient is not null then
                v_lang := public.member_lang(v_recipient);
                v_kids := coalesce(r.children_names,
                                   case when v_lang = 'es' then 'tu cuidado'
                                        else 'your care' end);
                if v_has_summary then
                    insert into public.notifications
                        (user_id, type, title, body, care_need_id, link)
                    values (
                        v_recipient,
                        'village_update',
                        case when v_lang = 'es' then 'Tu resumen del cuidado está listo'
                             else 'Your care summary is ready' end,
                        case when v_lang = 'es' then
                            (case when v_sitter is null or v_sitter = 'A member'
                                  then 'Tu cuidadora' else v_sitter end)
                            || ' compartió el resumen de ' || v_kids || '.'
                        else
                            coalesce(v_sitter, 'Your sitter')
                            || ' shared the summary for ' || v_kids || '.'
                        end,
                        r.care_need_id,
                        '/sits/' || r.id::text
                    );
                else
                    insert into public.notifications
                        (user_id, type, title, body, care_need_id, link)
                    values (
                        v_recipient,
                        'village_update',
                        case when v_lang = 'es' then 'El cuidado terminó'
                             else 'Care has ended' end,
                        case when v_lang = 'es' then
                            (case when v_sitter is null or v_sitter = 'A member'
                                  then 'Tu cuidadora' else v_sitter end)
                            || ' no compartió un resumen de ' || v_kids
                            || '. Este cuidado está completo — las novedades del día son su registro, y puedes verlas todas en la página del cuidado.'
                        else
                            coalesce(v_sitter, 'Your sitter')
                            || ' did not share a summary for ' || v_kids
                            || '. This care is complete — the updates from the day are its record, and you can see them all on the care page.'
                        end,
                        r.care_need_id,
                        '/sits/' || r.id::text
                    );
                end if;
            end if;
        end loop;
    end loop;
end;
$$;

revoke execute on function public.care_close_sweep() from public, anon, authenticated;
grant execute on function public.care_close_sweep() to service_role;
