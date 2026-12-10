-- ════════════════════════════════════════════════════════════
-- 20261210010000 — Two-way referrals: caregivers refer families
-- (Breada approved 2026-12-09)
--
-- The referral door swings both ways. Until now a caregiver
-- could be referred BY a family (Batch 4 link flow) and could
-- invite a family by email (Batch 3), but she had no referral
-- LINK of her own for a family — no token, no attribution
-- choice, no landing — and a family's vouch, once recorded,
-- surfaced nowhere a caregiver could read it.
--
--   §1  referral_links gains purpose + attribution_choice.
--       Existing rows are caretaker referrals by construction
--       (purpose defaults to 'caretaker_referral'); the Batch 4
--       mint and resolve paths are untouched.
--   §2  waitlist gains referrer_attribution_choice — the
--       choice the referring caregiver made on HER link,
--       stamped on the family's row at signup. It mirrors
--       pending_referrals.attribution_choice (20261207030000)
--       and governs every member-facing display of the vouch.
--       The row's referrer_display stays the operator snapshot
--       (Build #6: "what the admin queue shows"); the choice
--       never reaches the operator's view of the fact.
--   §3  create_family_referral_link — the member mint. ONE
--       security-definer RPC, invite_family_as_sitter's shape:
--       the caller comes from auth.uid(), the row is composed
--       server-side, and the gates are the settled model's —
--       the caller must be a caregiver AND hold standing
--       (standing_tier = 'member'): a vouch counts only from a
--       member who has standing herself, and her name attaches
--       to it (reputation staking). Links expire in 90 days
--       (the referral_links default) and are capped at 10 live
--       links per caregiver. The raw token is returned exactly
--       once, at mint; only its SHA-256 is stored.
--   §4  resolve_family_referral_link — the landing's one door.
--       Anon-callable like resolve_referral_code: the token is
--       the credential. It returns ONLY the attribution choice
--       and the display THAT CHOICE permits — a name in first +
--       initial or initials form, or no name at all. The
--       operator snapshot and the referrer's member id NEVER
--       cross this door (verifier defect D1, 2026-12-09: the
--       first cut returned them beside the display, so a
--       private or anonymous vouch leaked the caregiver's name
--       to anyone holding the link — the display surfaces were
--       clean and the payload was not). Unknown, revoked,
--       expired, and wrong-purpose tokens all answer the same
--       {valid: false}: no oracle. Profile privacy is honored
--       structurally: the landing receives no photo, no bio,
--       no contact, no profile link — nothing about the
--       caregiver beyond the label her own choice allows.
--   §6  stamp_family_referral_attribution — the vouch is
--       attached SERVER-SIDE. The waitlist form, having
--       inserted its row, calls this with the token it arrived
--       on and the email it just registered; the function —
--       never the client — writes referrer_member_id,
--       referrer_display (the operator snapshot), the choice,
--       and the referred_by text onto the fresh row. It
--       answers {ok} and nothing else, stamps only a row
--       created within the last hour whose referral fields are
--       still empty, and is idempotent. The token remains the
--       credential; the name travels only inside the database.
--   §5  get_family_standing_display — what a caregiver reads
--       on a family: the vouch label and the completed-session
--       count. The label follows the recorded choice with
--       get_referred_by's viewer rule generalized: a real name
--       (first name + last initial) is handed out only to the
--       family herself or a member connected to her; initials
--       are public by the referrer's choice; anonymous reads
--       "a member"; private reads NOTHING — the vouch still
--       counts in full toward review, it simply never displays.
--       Legacy arrivals (a Build #6 code or a Batch 3 sitter
--       invitation, no stored choice) read as first_name_initial,
--       the platform convention both flows already use. The
--       test-account rule matches members_preview: a test family
--       is invisible to real viewers and vice versa.
--
-- The approval stamp that marks a referred family's standing
-- source (standing_door = 'vouched') rides in
-- approve-waitlist-user.js with this migration — a best-effort
-- garnish in that function's established pattern. It records
-- the source; it does NOT promote the tier. Standing is earned
-- per the model (files/family-standing-model-2026-12-05.md);
-- this build records the path-(1) evidence and displays it.
-- ════════════════════════════════════════════════════════════

-- ── §1 ── referral_links: purpose + the referrer's choice ────
alter table public.referral_links
    add column if not exists purpose text not null default 'caretaker_referral',
    add column if not exists attribution_choice text;

do $$
begin
    if not exists (
        select 1 from pg_constraint
         where conname = 'referral_links_purpose_check'
           and conrelid = 'public.referral_links'::regclass
    ) then
        alter table public.referral_links
            add constraint referral_links_purpose_check
            check (purpose in ('caretaker_referral', 'family_referral'));
    end if;
    if not exists (
        select 1 from pg_constraint
         where conname = 'referral_links_attribution_choice_check'
           and conrelid = 'public.referral_links'::regclass
    ) then
        alter table public.referral_links
            add constraint referral_links_attribution_choice_check
            check (attribution_choice is null or attribution_choice in
                ('first_name_initial', 'initials', 'anonymous', 'private'));
    end if;
end $$;

comment on column public.referral_links.purpose is
    'Two-way referrals (2026-12-09): caretaker_referral = the Batch 4 link a family uses to refer a caretaker (the original flow); family_referral = a link a standing caregiver mints to refer a family (create_family_referral_link). The two resolve paths never cross.';
comment on column public.referral_links.attribution_choice is
    'Two-way referrals (2026-12-09): on family_referral rows, how the referring caregiver chose to be credited — first_name_initial | initials | anonymous | private. Chosen at mint, travels with the link, and is stamped onto the family''s waitlist row at signup. NULL on caretaker_referral rows (that flow takes the choice on the form, into pending_referrals).';

-- ── §2 ── waitlist: the choice rides onto the family's row ───
alter table public.waitlist
    add column if not exists referrer_attribution_choice text;

do $$
begin
    if not exists (
        select 1 from pg_constraint
         where conname = 'waitlist_referrer_attribution_choice_check'
           and conrelid = 'public.waitlist'::regclass
    ) then
        alter table public.waitlist
            add constraint waitlist_referrer_attribution_choice_check
            check (referrer_attribution_choice is null or referrer_attribution_choice in
                ('first_name_initial', 'initials', 'anonymous', 'private'));
    end if;
end $$;

comment on column public.waitlist.referrer_attribution_choice is
    'Two-way referrals (2026-12-09): set ONLY when the signup arrived through a caregiver''s family-referral link — how that caregiver chose to be credited for the vouch. Governs every member-facing display of the vouch (get_family_standing_display). NULL for every other arrival, including Build #6 code referrals and Batch 3 sitter invitations, which predate the choice and read as first_name_initial under the viewer rule.';

-- ── §3 ── The member mint ────────────────────────────────────
-- Returns jsonb: {ok: true, token, expires_at} or
-- {ok: false, reason: 'signed_out' | 'not_caregiver' |
--  'no_standing' | 'invalid_choice' | 'cap'}.
create or replace function public.create_family_referral_link(
    p_attribution_choice text default 'first_name_initial'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
    v_caller uuid := auth.uid();
    v_member public.members%rowtype;
    v_choice text := coalesce(nullif(btrim(p_attribution_choice), ''), 'first_name_initial');
    v_token text;
    v_expires timestamptz;
    v_live int;
begin
    if v_caller is null then
        return jsonb_build_object('ok', false, 'reason', 'signed_out');
    end if;

    select * into v_member from public.members where id = v_caller;
    if not found then
        return jsonb_build_object('ok', false, 'reason', 'not_caregiver');
    end if;

    -- A caregiver, by any of the schema's three witnesses: the
    -- primary role, the roles array, or a caregiver profile.
    if not (
        v_member.role in ('caregiver', 'both')
        or 'caregiver' = any (coalesce(v_member.roles, '{}'::text[]))
        or exists (select 1 from public.caregiver_profiles cp where cp.user_id = v_caller)
    ) then
        return jsonb_build_object('ok', false, 'reason', 'not_caregiver');
    end if;

    -- The settled gate: a vouch counts only from a member who
    -- holds standing herself. A provisional caregiver
    -- (standing_tier 'concierge' or 'waitlist') cannot issue
    -- one — full stop, no matter her role.
    if coalesce(v_member.standing_tier, 'concierge') <> 'member' then
        return jsonb_build_object('ok', false, 'reason', 'no_standing');
    end if;

    if v_choice not in ('first_name_initial', 'initials', 'anonymous', 'private') then
        return jsonb_build_object('ok', false, 'reason', 'invalid_choice');
    end if;

    select count(*) into v_live
      from public.referral_links
     where referrer_member_id = v_caller
       and purpose = 'family_referral'
       and not revoked
       and expires_at > now();
    if v_live >= 10 then
        return jsonb_build_object('ok', false, 'reason', 'cap');
    end if;

    -- 256-bit token, base64url — the Batch 4 shape. Only the
    -- SHA-256 is stored, so the table alone can never
    -- reconstruct a live link.
    v_token := translate(encode(gen_random_bytes(32), 'base64'), '+/=', '-_');
    v_expires := now() + interval '90 days';

    insert into public.referral_links (
        token_hash, referrer_member_id, purpose, attribution_choice,
        created_by, expires_at
    ) values (
        encode(sha256(convert_to(v_token, 'UTF8')), 'hex'),
        v_caller, 'family_referral', v_choice,
        'member:family-referral', v_expires
    );

    return jsonb_build_object(
        'ok', true,
        'token', v_token,
        'expires_at', v_expires
    );
end;
$$;

revoke all on function public.create_family_referral_link(text) from public, anon;
grant execute on function public.create_family_referral_link(text) to authenticated, service_role;

comment on function public.create_family_referral_link(text) is
    'Two-way referrals (2026-12-09): a caregiver WITH standing (standing_tier = member) mints her personal family-referral link. Returns the raw token once; stores only its SHA-256 in referral_links with purpose family_referral and her attribution choice. 90-day expiry, max 10 live links.';

-- ── §4 ── Resolve a family-referral token for the landing ────
-- Returns jsonb: {valid: false} or {valid: true,
-- attribution_choice, display}.
--   display  — the name form the choice permits on public
--              surfaces (null for anonymous / private).
-- NOTHING else crosses: no snapshot, no member id (D1). The
-- waitlist row learns the vouch from
-- stamp_family_referral_attribution (§6), server-side.
create or replace function public.resolve_family_referral_link(p_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
declare
    v_link public.referral_links%rowtype;
    v_referrer public.members%rowtype;
    v_first text;
    v_last_initial text;
    v_snapshot text;
    v_display text;
begin
    if p_token is null or btrim(p_token) = '' then
        return jsonb_build_object('valid', false);
    end if;

    select * into v_link
      from public.referral_links
     where token_hash = encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex')
       and purpose = 'family_referral'
       and not revoked
       and expires_at > now();
    if not found or v_link.referrer_member_id is null then
        return jsonb_build_object('valid', false);
    end if;

    select * into v_referrer from public.members where id = v_link.referrer_member_id;
    if not found then
        return jsonb_build_object('valid', false);
    end if;

    v_first := coalesce(nullif(btrim(v_referrer.first_name), ''), 'A member');
    v_last_initial := case when coalesce(btrim(v_referrer.last_name), '') <> ''
                           then ' ' || left(btrim(v_referrer.last_name), 1) || '.'
                           else '' end;
    v_snapshot := v_first || v_last_initial;

    -- initials reads "K. S." — first initial, then the last
    -- initial v_last_initial already carries in " X." form.
    v_display := case v_link.attribution_choice
        when 'first_name_initial' then v_snapshot
        when 'initials' then left(v_first, 1) || '.' ||
            case when v_last_initial <> '' then ' ' || right(v_last_initial, 2) else '' end
        else null
    end;

    return jsonb_build_object(
        'valid', true,
        'attribution_choice', v_link.attribution_choice,
        'display', v_display
    );
end;
$$;

revoke all on function public.resolve_family_referral_link(text) from public;
grant execute on function public.resolve_family_referral_link(text) to anon, authenticated, service_role;

comment on function public.resolve_family_referral_link(text) is
    'Two-way referrals (2026-12-09): the family-referral landing''s one door. Token in, the choice-permitted display out — and nothing else: no snapshot, no member id, no photo, bio, contact, or profile data about the referring caregiver (verifier defect D1: the first cut returned the snapshot + member id beside the display, leaking a private/anonymous referrer''s name to anyone holding the link). The vouch is attached to the waitlist row server-side by stamp_family_referral_attribution. Dead, revoked, expired, and caretaker-purpose tokens all answer {valid: false}.';

-- ── §5 ── The standing display a caregiver reads ─────────────
-- Returns jsonb: {has_vouch, label, completed_sessions}.
--   label — the full fragment to render ("Referred by Erin C."
--           / "Referred by a member"), or NULL when nothing may
--           display (a private vouch, or no vouch at all).
create or replace function public.get_family_standing_display(p_family_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
    v_viewer uuid := auth.uid();
    v_family public.members%rowtype;
    v_viewer_member public.members%rowtype;
    v_referrer_id uuid;
    v_choice text;
    v_referrer public.members%rowtype;
    v_connected boolean := false;
    v_sessions int := 0;
    v_label text := null;
    v_first text;
    v_last_initial text;
begin
    if v_viewer is null or p_family_id is null then
        return jsonb_build_object('has_vouch', false, 'label', null, 'completed_sessions', 0);
    end if;

    select * into v_family from public.members where id = p_family_id;
    if not found then
        return jsonb_build_object('has_vouch', false, 'label', null, 'completed_sessions', 0);
    end if;
    select * into v_viewer_member from public.members where id = v_viewer;
    if not found then
        return jsonb_build_object('has_vouch', false, 'label', null, 'completed_sessions', 0);
    end if;

    -- The test-account rule, members_preview's shape: test and
    -- real never see each other; one's own row always reads.
    if v_family.is_test is distinct from v_viewer_member.is_test
       and v_viewer <> p_family_id then
        return jsonb_build_object('has_vouch', false, 'label', null, 'completed_sessions', 0);
    end if;

    -- The vouch: the referral fact on the family's waitlist row,
    -- with the Batch 3 sitter-invitation stamp as the fallback
    -- (approval copied it onto the member row).
    select w.referrer_member_id, w.referrer_attribution_choice
      into v_referrer_id, v_choice
      from public.waitlist w
     where w.id = v_family.waitlist_entry_id;
    if v_referrer_id is null then
        v_referrer_id := v_family.invited_by_member_id;
    end if;

    select count(*) into v_sessions
      from public.sits s
     where s.status = 'completed'
       and (s.family_member_id = p_family_id or s.co_parent_member_id = p_family_id);

    if v_referrer_id is not null then
        select * into v_referrer from public.members where id = v_referrer_id;
    end if;

    if v_referrer_id is not null and found then
        v_connected := v_viewer = p_family_id or exists (
            select 1 from public.connections c
             where c.status = 'accepted'
               and ((c.requester_id = v_viewer and c.recipient_id = p_family_id)
                 or (c.requester_id = p_family_id and c.recipient_id = v_viewer))
        );

        v_first := coalesce(nullif(btrim(v_referrer.first_name), ''), '');
        v_last_initial := case when coalesce(btrim(v_referrer.last_name), '') <> ''
                               then ' ' || left(btrim(v_referrer.last_name), 1) || '.'
                               else '' end;

        v_label := case
            -- Private: the vouch counts in full toward review
            -- and displays NOWHERE. Not here, not anywhere.
            when v_choice = 'private' then null
            when v_choice = 'anonymous' then 'Referred by a member'
            when v_choice = 'initials' then
                'Referred by ' || left(v_first, 1) || '.' ||
                case when v_last_initial <> '' then ' ' || right(v_last_initial, 2) else '' end
            else
                -- first_name_initial, and every legacy arrival
                -- with no stored choice: the name travels only
                -- to the family herself or her connections —
                -- get_referred_by's rule, generalized.
                case when v_connected and v_first <> ''
                     then 'Referred by ' || v_first || v_last_initial
                     else 'Referred by a member' end
        end;
    end if;

    return jsonb_build_object(
        'has_vouch', v_referrer_id is not null,
        'label', v_label,
        'completed_sessions', v_sessions
    );
end;
$$;

revoke all on function public.get_family_standing_display(uuid) from public, anon;
grant execute on function public.get_family_standing_display(uuid) to authenticated, service_role;

comment on function public.get_family_standing_display(uuid) is
    'Two-way referrals (2026-12-09): the standing signal a caregiver reads on a family — the vouch label per the referrer''s attribution choice (private displays nothing) plus the family''s completed-session count. Test accounts are invisible across the test/real line, matching members_preview.';

-- ── §6 ── Attach the vouch to the waitlist row, server-side ──
-- The D1 fix's other half. The waitlist form inserts its row
-- WITHOUT any referrer fact (the client no longer holds one),
-- then calls this with the token it arrived on and the email
-- it just registered. The function resolves the token inside
-- the database and writes the vouch — referrer_member_id,
-- referrer_display (the operator snapshot: "First L.",
-- whatever the choice, because display is presentation and
-- the vouch is vetting — the 20261207030000 rule),
-- referrer_attribution_choice, and the referred_by queue
-- text — onto the row. Guards: the token must be a live
-- family_referral link; the row must be fresh (created within
-- the last hour — the call follows the insert by seconds) and
-- still unstamped. Returns {ok: true|false} and nothing else:
-- no name, no id, no display ever leaves through here either.
create or replace function public.stamp_family_referral_attribution(
    p_token text,
    p_email text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
    v_link public.referral_links%rowtype;
    v_referrer public.members%rowtype;
    v_snapshot text;
    v_updated int;
begin
    if p_token is null or btrim(p_token) = '' or p_email is null or btrim(p_email) = '' then
        return jsonb_build_object('ok', false);
    end if;

    select * into v_link
      from public.referral_links
     where token_hash = encode(sha256(convert_to(btrim(p_token), 'UTF8')), 'hex')
       and purpose = 'family_referral'
       and not revoked
       and expires_at > now();
    if not found or v_link.referrer_member_id is null then
        return jsonb_build_object('ok', false);
    end if;

    select * into v_referrer from public.members where id = v_link.referrer_member_id;
    if not found then
        return jsonb_build_object('ok', false);
    end if;

    v_snapshot := coalesce(nullif(btrim(v_referrer.first_name), ''), 'A member')
        || case when coalesce(btrim(v_referrer.last_name), '') <> ''
                then ' ' || left(btrim(v_referrer.last_name), 1) || '.'
                else '' end;

    update public.waitlist w
       set referrer_member_id = v_link.referrer_member_id,
           referrer_display = v_snapshot,
           referrer_attribution_choice = v_link.attribution_choice,
           referred_by = v_snapshot
     where lower(w.email) = lower(btrim(p_email))
       and w.referrer_member_id is null
       and w.created_at > now() - interval '1 hour';
    get diagnostics v_updated = row_count;

    return jsonb_build_object('ok', v_updated = 1);
end;
$$;

revoke all on function public.stamp_family_referral_attribution(text, text) from public;
grant execute on function public.stamp_family_referral_attribution(text, text) to anon, authenticated, service_role;

comment on function public.stamp_family_referral_attribution(text, text) is
    'Two-way referrals (2026-12-09, the D1 fix): attaches a caregiver''s family-referral vouch to the waitlist row that just signed up with her token — server-side, so the referrer''s member id and operator snapshot never cross to an anonymous client. Stamps only a fresh (<1h), unstamped row matched by email; answers {ok} and nothing else.';
