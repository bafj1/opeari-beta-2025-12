-- ============================================================================
-- Batch 3 (2026-12-02): sitter-invites-family, the operator
-- dashboard's data, and the "free during beta" pair
-- ============================================================================
-- Rides on top of the whole chain through 20261201001800_batch2.sql.
-- FILE ONLY in its build — applied at ship time, in manifest order.
-- Breada approved all three items on Dec 2.
--
--   §1  Sitter-invites-family. A sitter can invite a family she has
--       cared for. The invitation is a waitlist row like any other
--       arrival — status pending, the operator's personal review,
--       NEVER auto-approved — with the referral fact attached the
--       Build #6 way (referrer_member_id / referrer_display, so the
--       row rides the referral lane in the queue) PLUS the specific
--       marker this batch adds: invited_by_member_id. The queue
--       shows that marker as "invited by their sitter" so the
--       operator can tell a sitter's invitation apart from a
--       referral-code arrival at a glance.
--
--       The write goes through ONE security-definer RPC,
--       invite_family_as_sitter: the caller must be an approved
--       caregiver member (her own member row, role caregiver), the
--       email is normalized and deduped against members and the
--       pending waitlist, and the referrer fields are composed
--       server-side from the CALLER's row — a client can never
--       attach someone else's name to an invitation.
--
--       At approval, approve-waitlist-user stamps the new member
--       row with invited_by_member_id (best-effort, the Build #9
--       tolerated pattern) and creates the accepted connection
--       between the family and the sitter — she cared for their
--       children; the connection is a fact, and it is what lets
--       the endorsement form open. The family's home then carries
--       ONE prompt: endorse the sitter who invited you. Answering
--       is the family's choice; "Not now" stamps
--       endorsement_prompt_dismissed_at and the prompt never
--       returns (the Settings → Reviews path stays open forever).
--
--   §2  The operator dashboard reads only what already exists —
--       sits, sitter_reports, reflection_flags, member_review_flags,
--       waitlist, member_approvals, concierge_alert_log — through
--       the secret-gated get-operator-stats function on the service
--       role. NO new tables, NO new client grants: nothing in this
--       section changes the database at all. The founder-time trend
--       is assembled from those logs (each logged operator event —
--       an alert, a flag, a report, an approval — stands for one
--       touch); the operator clocks nothing by hand.
--
--   §3  "Free during beta" is copy only — one quiet line by the
--       signup page's join button, and one warm paragraph in the
--       approval welcome email. No schema. It appears NOWHERE in
--       the booking flow, and names no price and no model.
-- ============================================================================

-- ── §1a ── the invitation marker, on both rows it travels with ────

alter table public.waitlist
    add column if not exists invited_by_member_id uuid
        references public.members(id) on delete set null;

create index if not exists waitlist_invited_by_idx
    on public.waitlist (invited_by_member_id)
    where invited_by_member_id is not null;

comment on column public.waitlist.invited_by_member_id is
    'Batch 3: set ONLY by invite_family_as_sitter — the member id of the sitter who invited this family. Distinct from the Build #6 referral fact: a row can carry a referrer without being a sitter invitation.';

alter table public.members
    add column if not exists invited_by_member_id uuid
        references public.members(id) on delete set null;

alter table public.members
    add column if not exists endorsement_prompt_dismissed_at timestamptz;

comment on column public.members.invited_by_member_id is
    'Batch 3: stamped at approval from the waitlist row — the sitter who invited this family. Drives the one-time endorsement prompt on the family home.';
comment on column public.members.endorsement_prompt_dismissed_at is
    'Batch 3: the family answered or dismissed the endorsement prompt; the prompt never renders again once stamped.';

-- ── §1b ── the one write path: invite_family_as_sitter ────────────
-- Returns jsonb: {ok: true} or {ok: false, reason: 'not_caregiver'
-- | 'invalid_email' | 'already_member' | 'already_waitlisted'}.
-- The client renders each reason in plain words; nothing about a
-- refusal leaks whether some OTHER field matched.

create or replace function public.invite_family_as_sitter(
    p_first_name text,
    p_last_name text,
    p_email text,
    p_zip_code text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_caller uuid := auth.uid();
    v_sitter public.members%rowtype;
    v_email text := lower(btrim(coalesce(p_email, '')));
    v_first text := btrim(coalesce(p_first_name, ''));
    v_last text := btrim(coalesce(p_last_name, ''));
    v_zip text := nullif(btrim(coalesce(p_zip_code, '')), '');
    v_display text;
begin
    if v_caller is null then
        return jsonb_build_object('ok', false, 'reason', 'not_caregiver');
    end if;

    select * into v_sitter from public.members where id = v_caller;
    if not found or v_sitter.role <> 'caregiver' then
        return jsonb_build_object('ok', false, 'reason', 'not_caregiver');
    end if;

    if v_email = '' or position('@' in v_email) < 2
       or v_first = '' then
        return jsonb_build_object('ok', false, 'reason', 'invalid_email');
    end if;

    if exists (select 1 from public.members m
                where lower(m.email) = v_email) then
        return jsonb_build_object('ok', false, 'reason', 'already_member');
    end if;

    if exists (select 1 from public.waitlist w
                where lower(w.email) = v_email
                  and w.status = 'pending') then
        return jsonb_build_object('ok', false, 'reason', 'already_waitlisted');
    end if;

    -- The display the queue shows: first name + last initial, the
    -- platform's standing convention for naming a member to someone
    -- who is not connected to them yet.
    v_display := v_sitter.first_name
        || case when coalesce(v_sitter.last_name, '') <> ''
                then ' ' || left(v_sitter.last_name, 1) || '.'
                else '' end;

    insert into public.waitlist (
        first_name, last_name, email, zip_code, role,
        hear_about_us, referred_by,
        referrer_member_id, referrer_display, invited_by_member_id
    ) values (
        v_first, v_last, v_email, v_zip, 'family',
        'sitter_invite', v_display,
        v_sitter.id, v_display, v_sitter.id
    );

    return jsonb_build_object('ok', true);
exception
    when unique_violation then
        -- The waitlist email unique index raced us: the family is
        -- on the list already, which is the answer either way.
        return jsonb_build_object('ok', false, 'reason', 'already_waitlisted');
end;
$$;

revoke all on function public.invite_family_as_sitter(text, text, text, text)
    from public, anon;
grant execute on function public.invite_family_as_sitter(text, text, text, text)
    to authenticated;
