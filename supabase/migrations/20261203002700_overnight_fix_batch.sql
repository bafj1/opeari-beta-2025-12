-- ════════════════════════════════════════════════════════════
-- Overnight fix batch (2026-12-03) — the fixes specced by the
-- 2026-12-02 overnight audit (hidden_files/overnight-audit-
-- 2026-12-02.md §2.1, §2.3, finding #8). Three independent
-- sections; no schema shape changes beyond one additive,
-- nullable column.
--
--   §1 · D-1 (HIGH): the community comments/likes SELECT
--        policies were roles={public} USING(true) — anyone on
--        the internet could read every comment and like with
--        the site's own public anon key (proven live). They
--        become authenticated-only, mirroring posts. Every
--        legitimate reader is signed in; writes were never
--        exposed and are untouched.
--   §2 · The care-close sweep's 48-hour finalize told parents
--        "Your care summary is ready" even when the sitter
--        never shared a summary. The finalize notice now
--        branches on whether a summary exists.
--   §3 · The shared summary's "Care by" byline re-resolved the
--        sitter's member row at view time and collapsed to
--        "A member" whenever that read came back empty.
--        create_summary_share now stamps the sitter's display
--        label onto the link row at creation; the public
--        resolver prefers the stored label.
-- ════════════════════════════════════════════════════════════

-- ── §1 ── D-1: comments & likes are members-only reads ────
drop policy "Users can view comments" on public.post_comments;
create policy "Users can view comments" on public.post_comments
    for select to authenticated using (true);

drop policy "Users can view comment likes" on public.comment_likes;
create policy "Users can view comment likes" on public.comment_likes
    for select to authenticated using (true);

drop policy "Users can view likes" on public.post_likes;
create policy "Users can view likes" on public.post_likes
    for select to authenticated using (true);

-- ── §2 ── care_close_sweep: honest finalize notice ────────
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
        insert into public.notifications
            (user_id, type, title, body, care_need_id, link)
        values (
            r.caregiver_member_id,
            'village_update',
            'Care is still open',
            'The care booked until ' || to_char(v_booked at time zone v_zone, 'FMHH:MI AM')
                || ' is still showing as open. When you leave, tap End care on the care page so the family gets the right end time.',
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
        insert into public.notifications
            (user_id, type, title, body, care_need_id, link)
        values (
            r.caregiver_member_id,
            'village_update',
            'Your care summary is still open',
            'You have about a day left to finish the summary for '
                || coalesce(r.children_names, 'this care')
                || ' — the window closes '
                || to_char((r.care_ended_at + interval '48 hours') at time zone v_zone, 'FMMon FMDD, FMHH:MI AM') || '.',
            r.care_need_id,
            '/sits/' || r.id::text
        );
        update public.sits set summary_reminder_sent_at = now() where id = r.id;
    end loop;

    -- 3 · Auto-confirm: a pending end time the family never
    -- answered within 24 hours stands as the record, and both
    -- sides hear that it did.
    for r in
        select s.* from public.sits s
         where s.end_confirm_state = 'pending'
           and s.care_ended_at <= now() - interval '24 hours'
    loop
        select public.sit_zone(f.timezone) into v_zone
          from public.members f where f.id = r.family_member_id;
        v_sitter := coalesce(public.wave2_member_label(r.caregiver_member_id), 'Your sitter');

        update public.sits
           set end_confirm_state = 'auto_confirmed',
               end_confirmed_at = now(),
               updated_at = now()
         where id = r.id;

        foreach v_recipient in array array[r.family_member_id, r.co_parent_member_id] loop
            if v_recipient is not null then
                insert into public.notifications
                    (user_id, type, title, body, care_need_id, link)
                values (
                    v_recipient,
                    'village_update',
                    'End time confirmed',
                    v_sitter || ' left at '
                        || to_char(r.actual_end_at at time zone v_zone, 'FMHH:MI AM')
                        || ' — since we did not hear back, that time now stands as the record.',
                    r.care_need_id,
                    '/sits/' || r.id::text
                );
            end if;
        end loop;

        insert into public.notifications
            (user_id, type, title, body, care_need_id, link)
        values (
            r.caregiver_member_id,
            'village_update',
            'End time confirmed',
            'Your leave time of '
                || to_char(r.actual_end_at at time zone v_zone, 'FMHH:MI AM')
                || ' now stands as the record for this care.',
            r.care_need_id,
            '/sits/' || r.id::text
        );
    end loop;

    -- 4 · Window close: 48 hours after care ended, the booking
    -- completes with the record it has. The need fulfills (the
    -- fulfill_care_need effect, done directly: that RPC requires
    -- an authenticated participant and the sweep is neither), the
    -- summary-email trigger fires on the transition, and both
    -- parents are told in-app. Overnight fix batch (2026-12-03):
    -- the notice now tells the truth about the summary. A summary
    -- the sitter actually shared keeps the "ready" wording; when
    -- she never shared one, the notice says care ended and no
    -- summary was shared — the day's updates are the record, and
    -- the family hears exactly that, never a summary that does
    -- not exist. (Server notifications are English-only; there is
    -- no ES path for this surface yet.)
    for r in
        select s.* from public.sits s
         where s.care_ended_at is not null
           and s.status in ('confirmed', 'in_progress')
           and s.care_ended_at <= now() - interval '48 hours'
    loop
        v_sitter := coalesce(public.wave2_member_label(r.caregiver_member_id), 'Your sitter');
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
                if v_has_summary then
                    insert into public.notifications
                        (user_id, type, title, body, care_need_id, link)
                    values (
                        v_recipient,
                        'village_update',
                        'Your care summary is ready',
                        v_sitter || ' shared the summary for '
                            || coalesce(r.children_names, 'your care') || '.',
                        r.care_need_id,
                        '/sits/' || r.id::text
                    );
                else
                    insert into public.notifications
                        (user_id, type, title, body, care_need_id, link)
                    values (
                        v_recipient,
                        'village_update',
                        'Care has ended',
                        v_sitter || ' did not share a summary for '
                            || coalesce(r.children_names, 'your care')
                            || '. This care is complete — the updates from the day are its record, and you can see them all on the care page.',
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

-- ── §3 ── The share link carries the sitter's label ───────
alter table public.summary_share_links
    add column if not exists sitter_label text;

comment on column public.summary_share_links.sitter_label is
    'Overnight fix batch (2026-12-03): the sitter''s display label (first name + last initial) stamped by create_summary_share at link creation. The public shared-summary resolver prefers it over re-resolving the member row at view time, so the keepsake byline names the sitter exactly as the family saw her — never a placeholder.';

create or replace function public.create_summary_share(p_sit_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  owner_id uuid;
  caregiver_id uuid;
  v_label text;
  existing text;
  existing_expires timestamptz;
  new_token text;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  select family_member_id, caregiver_member_id into owner_id, caregiver_id
    from public.sits
   where id = p_sit_id;

  if owner_id is null then
    raise exception 'care session not found';
  end if;

  if owner_id <> me then
    raise exception 'only the parent can share this summary';
  end if;

  v_label := public.wave2_member_label(caregiver_id);

  select token, expires_at into existing, existing_expires
    from public.summary_share_links
   where sit_id = p_sit_id;

  if existing is not null
     and (existing_expires is null or existing_expires > now()) then
    -- A live link minted before the label existed (or by a path
    -- that did not stamp it) picks its label up here, once —
    -- the token itself never rotates under a family that
    -- already sent it.
    if v_label is not null then
      update public.summary_share_links
         set sitter_label = v_label
       where sit_id = p_sit_id and sitter_label is null;
    end if;
    return existing;
  end if;

  new_token := encode(extensions.gen_random_bytes(32), 'hex');

  insert into public.summary_share_links (sit_id, token, created_at, expires_at, sitter_label)
  values (p_sit_id, new_token, now(), now() + interval '90 days', v_label)
  on conflict (sit_id) do update
     set token = excluded.token,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at,
         sitter_label = excluded.sitter_label;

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

-- Links already live carry their label from today forward.
update public.summary_share_links l
   set sitter_label = public.wave2_member_label(s.caregiver_member_id)
  from public.sits s
 where s.id = l.sit_id
   and l.sitter_label is null;
