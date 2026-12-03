-- ============================================================================
-- Batch 4 (2026-12-02): the public referral link — a parent refers a
-- nanny through a structured form; the nanny is notified and chooses
-- for herself whether to join; the referral attaches when she applies
-- and goes live on her profile only when she is approved.
-- ============================================================================
-- Breada's design (2026-12-02): the comment is the front door, the
-- link is the follow-up. A mom gets a link (prefilled where known),
-- completes a structured written referral — the qualities Opeari
-- tracks, so the data stays clean — plus her own contact details as
-- the reference. The nanny is then told she has been referred and is
-- invited to join the waitlist herself. A referral NEVER auto-adds
-- her: no account, no waitlist row, nothing public.
--
-- The adversarial audit's four guards are built in, not bolted on:
--   1. DISPLAY STAYS GATED. A pending referral renders nowhere.
--      §4's display RPC reads only CONVERTED rows (converted at the
--      nanny's approval, by the approval function) that carry the
--      referrer's share consent. The tables themselves are locked
--      down like password_history: RLS on, no app-role grants; the
--      only doors are the service role and the definer functions.
--   2. NO FREE-TEXT IN THE NOTIFICATION EMAIL. The email (sent by
--      the submit function, not this file) carries the referrer's
--      first name + last initial and the structured tags — never
--      the note. She reads the note only in-app, after joining.
--   3. LINK TOKENS ≥128-BIT. referral_links stores only the SHA-256
--      of a 256-bit random token. (The audit's cautionary precedent
--      was resolve_referral_code's ~4-hex space; nothing here
--      resolves by a short code.)
--   4. CAPS + EXPIRY. Submission caps live in the submit function
--      (per nanny, per referrer, per IP). Never-claimed referrals
--      carry expires_at (12 months, the settled child-record
--      discipline) and every read path in this file treats an
--      expired pending row as dead; links expire at 90 days.
--
-- §1 referral_links — minted by the admin-gated create function.
-- §2 pending_referrals — the submission ledger.
-- §3 resolve_referral_link — token → prefill, nothing more.
-- §4 get_referred_by — the profile display's one door.
-- §5 the waitlist attach trigger — when the nanny applies with a
--    matching email or phone, the referral attaches to her waitlist
--    row so the operator queue can flag her as referred.
-- ============================================================================

-- ── §1 ── Referral links: hash only, locked down ────────────────────
create table if not exists public.referral_links (
    id uuid primary key default gen_random_uuid(),
    -- SHA-256 hex of the token. The token itself (256-bit random,
    -- base64url) exists only in the link that was sent.
    token_hash text not null unique,
    referrer_member_id uuid references public.members(id) on delete set null,
    referrer_name text,
    referrer_email text,
    referrer_phone text,
    created_by text not null default 'operator',
    created_at timestamptz not null default now(),
    expires_at timestamptz not null default now() + interval '90 days',
    revoked boolean not null default false
);

alter table public.referral_links enable row level security;
revoke all on table public.referral_links from anon, authenticated;
grant all on table public.referral_links to service_role;

comment on table public.referral_links is
    'Batch 4 (2026-12-02): prefilled referral links. Stores only the SHA-256 of a 256-bit token; RLS on, no app-role access — read/written by the service role and resolve_referral_link only.';

-- ── §2 ── Pending referrals: the submission ledger ──────────────────
create table if not exists public.pending_referrals (
    id uuid primary key default gen_random_uuid(),
    created_at timestamptz not null default now(),
    link_id uuid references public.referral_links(id) on delete set null,
    -- The referrer (the parent) and her contact, given as the
    -- reference. referrer_member_id is resolved by email when she
    -- is already a member, and again at conversion time.
    referrer_name text not null,
    referrer_email text not null,
    referrer_phone text,
    referrer_member_id uuid references public.members(id) on delete set null,
    -- Her two consent choices. share_consent gates ALL display
    -- (even the anonymized count); name_display_consent gates the
    -- named form for connected viewers.
    share_consent boolean not null default false,
    name_display_consent boolean not null default false,
    -- The nanny being referred. Her contact comes from the
    -- referrer — it is held privately, used for exactly one
    -- notification email and the later match, and never displayed
    -- while the referral is unconverted (guard 1 + guard 4).
    nanny_name text not null,
    nanny_email text not null,
    nanny_phone text,
    -- The structured referral: how long she cared for the
    -- referrer's children (a bucket key), the children's age groups
    -- (bucket keys), and strength tags — the SAME keys as the
    -- reflection tag set, so referral data and session data line
    -- up. The note is her words; it never enters the email.
    duration text not null,
    children_ages text[] not null default '{}',
    strength_tags text[] not null default '{}',
    note text not null,
    notify_language text not null default 'en',
    status text not null default 'pending'
        check (status in ('pending', 'attached', 'converted', 'expired')),
    waitlist_id uuid references public.waitlist(id) on delete set null,
    caregiver_member_id uuid references public.members(id) on delete set null,
    endorsement_id uuid references public.endorsements(id) on delete set null,
    emailed_at timestamptz,
    ip_hash text,
    expires_at timestamptz not null default now() + interval '12 months'
);

create index if not exists pending_referrals_nanny_email_idx
    on public.pending_referrals (lower(nanny_email))
    where status in ('pending', 'attached');
create index if not exists pending_referrals_waitlist_idx
    on public.pending_referrals (waitlist_id)
    where waitlist_id is not null;
create index if not exists pending_referrals_caregiver_idx
    on public.pending_referrals (caregiver_member_id)
    where status = 'converted';

alter table public.pending_referrals enable row level security;
revoke all on table public.pending_referrals from anon, authenticated;
grant all on table public.pending_referrals to service_role;

comment on table public.pending_referrals is
    'Batch 4 (2026-12-02): structured caregiver referrals submitted through the public referral link. Locked down (RLS on, no app-role grants): written by the submit function on the service role, attached by the §5 trigger, converted by the approval function, read for display only through get_referred_by. Unconverted rows are invisible everywhere and expire 12 months after submission.';

-- ── §3 ── Resolve a link token to its prefill ───────────────────────
-- The token is the credential (256-bit random), so this door may
-- stand open to anon — it returns the referrer's own prefill fields
-- and nothing else: no nanny data, no referral data, no counts.
create or replace function public.resolve_referral_link(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
    v_link public.referral_links%rowtype;
begin
    if p_token is null or length(p_token) < 32 then
        return null;
    end if;
    select * into v_link
      from public.referral_links
     where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
       and not revoked
       and expires_at > now()
     limit 1;
    if not found then
        return null;
    end if;
    return jsonb_build_object(
        'referrer_name', v_link.referrer_name,
        'referrer_email', v_link.referrer_email,
        'referrer_phone', v_link.referrer_phone
    );
end;
$$;

revoke execute on function public.resolve_referral_link(text) from public;
grant execute on function public.resolve_referral_link(text) to anon, authenticated, service_role;

-- ── §4 ── The profile display's one door ────────────────────────────
-- Returns the referral facts a profile may show for a caregiver:
--   count            — distinct referrers across the in-app ledger
--                      (caregiver_referrals) and converted link
--                      referrals that carry share consent.
--   name             — the earliest referrer's display name
--                      ("First L."), or null when that referrer did
--                      not consent to name display (link referrals),
--                      or when the caller is neither the caregiver
--                      nor connected to her (the viewer half of the
--                      rule, enforced below at the data layer).
--   own_referrals    — only when the caller IS the caregiver: the
--                      converted link referrals' notes + tags and
--                      the in-app referrals' notes, so the nanny can
--                      read in-app what was said about her (guard 2's
--                      other half: the full text lives here, never
--                      in the email).
create or replace function public.get_referred_by(p_caregiver_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_count integer;
    v_name text;
    v_own jsonb := null;
begin
    if p_caregiver_id is null then
        return jsonb_build_object('count', 0, 'name', null, 'own_referrals', null);
    end if;

    with referrers as (
        select cr.referrer_id::text as who,
               cr.created_at,
               false as is_link,
               true as name_ok,
               (m.first_name || coalesce(' ' || nullif(left(m.last_name, 1), '') || '.', '')) as display_name
          from public.caregiver_referrals cr
          left join public.members m on m.id = cr.referrer_id
         where cr.caregiver_id = p_caregiver_id
        union all
        select coalesce(pr.referrer_member_id::text, 'email:' || lower(pr.referrer_email), 'name:' || lower(pr.referrer_name)),
               pr.created_at,
               true as is_link,
               pr.name_display_consent,
               (split_part(pr.referrer_name, ' ', 1) ||
                coalesce(' ' || nullif(left(split_part(pr.referrer_name, ' ', 2), 1), '') || '.', ''))
          from public.pending_referrals pr
         where pr.caregiver_member_id = p_caregiver_id
           and pr.status = 'converted'
           and pr.share_consent
    ),
    deduped as (
        -- Name consent belongs to the PERSON, not the row: if she
        -- withheld it on any link referral, the name hides even if
        -- another row would have allowed it. (Caught in the staging
        -- rehearsal of this file: bool_or let an in-app row
        -- out-vote an explicit withholding.)
        select who, min(created_at) as first_at,
               bool_or(is_link and not name_ok) as withheld,
               (array_agg(display_name order by created_at))[1] as display_name
          from referrers
         group by who
    )
    select count(*),
           (select case when not d.withheld then d.display_name end
              from deduped d
             order by d.first_at, d.who
             limit 1)
      into v_count, v_name
      from deduped;

    -- The viewer half of the rule, enforced at the data layer
    -- too: a name is handed out only to the caregiver herself or
    -- to a member connected to her (an accepted connection,
    -- either direction). A stranger's client never receives the
    -- name at all — for them, only the count exists.
    if v_name is not null
       and auth.uid() is distinct from p_caregiver_id
       and not exists (
           select 1 from public.connections c
            where c.status = 'accepted'
              and ((c.requester_id = auth.uid() and c.recipient_id = p_caregiver_id)
                or (c.recipient_id = auth.uid() and c.requester_id = p_caregiver_id))
       ) then
        v_name := null;
    end if;

    if auth.uid() = p_caregiver_id then
        select jsonb_agg(item order by item_created) into v_own
          from (
            select pr.created_at as item_created,
                   jsonb_build_object(
                       'referrer_name', pr.referrer_name,
                       'note', pr.note,
                       'strength_tags', pr.strength_tags,
                       'duration', pr.duration,
                       'children_ages', pr.children_ages,
                       'created_at', pr.created_at
                   ) as item
              from public.pending_referrals pr
             where pr.caregiver_member_id = p_caregiver_id
               and pr.status = 'converted'
            union all
            select cr.created_at,
                   jsonb_build_object(
                       'referrer_name', (m.first_name || coalesce(' ' || nullif(left(m.last_name, 1), '') || '.', '')),
                       'note', cr.note,
                       'strength_tags', '{}'::text[],
                       'duration', cr.relationship,
                       'children_ages', '{}'::text[],
                       'created_at', cr.created_at
                   )
              from public.caregiver_referrals cr
              left join public.members m on m.id = cr.referrer_id
             where cr.caregiver_id = p_caregiver_id
          ) s;
    end if;

    return jsonb_build_object(
        'count', coalesce(v_count, 0),
        'name', v_name,
        'own_referrals', v_own
    );
end;
$$;

revoke execute on function public.get_referred_by(uuid) from public, anon;
grant execute on function public.get_referred_by(uuid) to authenticated, service_role;

-- ── §5 ── Attach on waitlist join ───────────────────────────────────
-- When the referred nanny applies — a waitlist row whose email or
-- phone matches a live pending referral — the referral attaches to
-- her row: the operator queue flags her as referred (via the
-- get-waitlist garnish), and the approval function converts the
-- referral when she is approved. Exception-safe by construction:
-- a referral problem must never break a signup.
create or replace function public.pending_referrals_attach()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_digits text := regexp_replace(coalesce(new.phone, ''), '\D', '', 'g');
begin
    -- Lazy expiry for this nanny's stale rows (guard 4's hygiene).
    update public.pending_referrals
       set status = 'expired'
     where status = 'pending'
       and expires_at <= now()
       and lower(nanny_email) = lower(new.email);

    update public.pending_referrals
       set status = 'attached',
           waitlist_id = new.id
     where status = 'pending'
       and expires_at > now()
       and (
           lower(nanny_email) = lower(new.email)
           or (
               length(v_digits) >= 10
               and length(regexp_replace(coalesce(nanny_phone, ''), '\D', '', 'g')) >= 10
               and right(regexp_replace(nanny_phone, '\D', '', 'g'), 10) = right(v_digits, 10)
           )
       );
    return new;
exception when others then
    return new;
end;
$$;

drop trigger if exists pending_referrals_attach on public.waitlist;
create trigger pending_referrals_attach
    after insert on public.waitlist
    for each row execute function public.pending_referrals_attach();
