-- ════════════════════════════════════════════════════════════
-- 20261210030000 — Beta agreement + beta feedback (2026-12-10)
--
-- The backend half of the beta feedback pair, approved by
-- Breada on 2026-12-10: before a founding member uses the beta
-- they accept a versioned beta agreement, and from anywhere in
-- the app they can send feedback — a bug, an idea, something
-- that felt off, or thanks — without leaving the page they are
-- on. This migration is storage plus exactly three doors; the
-- agreement screen, the feedback control, and the operator
-- email (netlify/functions/notify-beta-feedback.js) are the
-- other halves of the build.
--
-- What this adds, all new, nothing existing touched:
--
--   public.beta_agreements — one row per (member, version)
--     acceptance. The composite primary key makes accepting
--     the same version twice a no-op by construction, and a
--     future version is a new row, never an overwrite, so the
--     record of what was agreed to, and when, stays intact.
--
--   public.beta_feedback — one row per submission: the
--     category, the member's own words (stored trimmed), the
--     page path they were on, their locale, and a server-side
--     snapshot of their role/roles at submission
--     time, so a note still reads correctly after a profile
--     changes. Path hygiene, stated exactly: the shipped UI
--     sanitizes the path before sending (ids and token-shaped
--     segments redacted, query and hash cut — see
--     src/lib/betaFeedback.ts); the database itself only refuses
--     '?' and '#' (plus shape and length), so a direct RPC caller
--     could still store an id-bearing path they already know.
--     status / reviewed_at are the operator queue's
--     bookkeeping; operator_emailed_at is the notify
--     function's atomic claim stamp (one operator email per
--     row, ever — see that file).
--
--   Three SECURITY DEFINER RPCs, the only app doors:
--     get_beta_agreement(p_version)     — has the caller
--                                         accepted this version?
--     accept_beta_agreement(p_version)  — record it, idempotent,
--                                         returns the stored time
--     submit_beta_feedback(...)         — validate, rate-limit,
--                                         snapshot, insert
--
-- Access discipline: RLS is enabled with NO policies and every
-- table grant is revoked from public / anon / authenticated,
-- so the app roles cannot read, write, or even enumerate
-- either table directly — a member's feedback is never another
-- member's to see, and there is no client path that lists it.
-- The RPCs run as definer, derive the member from auth.uid()
-- (never from a parameter), and are executable by
-- authenticated only. The service role holds the tables for
-- the operator queue and the notify function. Deliberately no
-- is_member / is_admin helpers: those exist only on staging,
-- and this migration must apply identically everywhere.
--
-- Rate limit: 5 submissions per rolling hour and 20 per
-- rolling day, per member, counted under a per-member advisory
-- transaction lock so parallel submissions cannot race past
-- the count. Generous for a real member having a bad afternoon,
-- a hard ceiling for a script.
--
-- Error contract (the client maps these tokens to member copy;
-- they are stable strings, not prose):
--   beta_feedback_member_required — no signed-in member row
--   beta_feedback_invalid         — a field failed validation
--   beta_feedback_rate_limited    — hourly or daily ceiling hit
--
-- Additive and idempotent as practical: tables and indexes are
-- IF NOT EXISTS, functions are CREATE OR REPLACE, and the
-- RLS / grant statements re-assert cleanly, so a re-run is a
-- no-op. Account deletion needs no new code: both tables
-- cascade from members.
-- ════════════════════════════════════════════════════════════

-- ── Tables ──────────────────────────────────────────────────

create table if not exists public.beta_agreements (
    member_id   uuid not null references public.members (id) on delete cascade,
    version     text not null,
    accepted_at timestamptz not null default now(),
    primary key (member_id, version),
    -- Versions are short identifiers ('2026-12-10-v1' shaped),
    -- stored trimmed so ' v1' can never become a second version.
    constraint beta_agreements_version_check check (
        version = btrim(version)
        and char_length(version) between 1 and 100
    )
);

create table if not exists public.beta_feedback (
    id                  uuid primary key default gen_random_uuid(),
    member_id           uuid not null references public.members (id) on delete cascade,
    category            text not null,
    message             text not null,
    page_path           text not null,
    locale              text not null,
    -- Server-side snapshot at submission time (members.role /
    -- members.roles), never client-supplied.
    member_role         text,
    member_roles        text[] not null default '{}'::text[],
    status              text not null default 'open',
    operator_emailed_at timestamptz,
    created_at          timestamptz not null default now(),
    reviewed_at         timestamptz,
    constraint beta_feedback_category_check check (
        category in ('bug', 'idea', 'something_felt_off', 'thanks')
    ),
    -- Stored trimmed (the RPC trims; the column refuses
    -- anything else, whoever writes it). btrim's default set
    -- is spaces only, so the whitespace set is spelled out.
    constraint beta_feedback_message_check check (
        message = btrim(message, E' \t\n\r')
        and char_length(message) between 1 and 4000
    ),
    -- Path only: starts with '/', bounded, and no '?' or '#'.
    -- Id/token redaction is the shipped UI's job (betaFeedback.ts);
    -- the column does not claim it.
    constraint beta_feedback_page_path_check check (
        left(page_path, 1) = '/'
        and char_length(page_path) <= 500
        and position('?' in page_path) = 0
        and position('#' in page_path) = 0
    ),
    constraint beta_feedback_locale_check check (
        locale in ('en', 'es')
    ),
    constraint beta_feedback_status_check check (
        status in ('open', 'reviewed')
    )
);

comment on table public.beta_agreements is
    'One row per (member, version) beta agreement acceptance. Written only by accept_beta_agreement; no app-role table access. Added 2026-12-10.';
comment on column public.beta_agreements.version is
    'The agreement version identifier the member accepted, stored trimmed. A new version is a new row, never an overwrite.';
comment on column public.beta_agreements.accepted_at is
    'When the member first accepted this version. Re-accepting returns this stored time unchanged.';

comment on table public.beta_feedback is
    'Beta feedback submissions (bug / idea / something_felt_off / thanks), written only by submit_beta_feedback. No app-role table access: members cannot list feedback, their own or anyone else''s. Added 2026-12-10.';
comment on column public.beta_feedback.message is
    'The member''s own words, stored trimmed, 1–4000 characters.';
comment on column public.beta_feedback.page_path is
    'The page path the member was on. The shipped UI sanitizes ids/tokens and cuts query and hash; the column itself only refuses ? and # (plus shape and length).';
comment on column public.beta_feedback.member_role is
    'Server-side snapshot of members.role at submission time.';
comment on column public.beta_feedback.member_roles is
    'Server-side snapshot of members.roles at submission time.';
comment on column public.beta_feedback.operator_emailed_at is
    'Atomic claim stamp for the operator email: notify-beta-feedback stamps it where null before its one send, and clears only its own stamp if the send fails.';
comment on column public.beta_feedback.reviewed_at is
    'When the operator marked the submission reviewed; null while open.';

-- The operator queue reads open-first, newest first; the rate
-- limit and any per-member history read by member and time.
create index if not exists beta_feedback_status_created_idx
    on public.beta_feedback (status, created_at desc);
create index if not exists beta_feedback_member_created_idx
    on public.beta_feedback (member_id, created_at desc);

-- ── Access: no app door but the RPCs ────────────────────────
-- RLS on with no policies denies the app roles even if a grant
-- ever drifts back; the revokes make the tables unreachable in
-- the first place. The service role (operator queue, notify
-- function) holds them outright.

alter table public.beta_agreements enable row level security;
alter table public.beta_feedback enable row level security;

revoke all on table public.beta_agreements from public, anon, authenticated;
revoke all on table public.beta_feedback from public, anon, authenticated;
grant all on table public.beta_agreements to service_role;
grant all on table public.beta_feedback to service_role;

-- ── RPCs ────────────────────────────────────────────────────
-- All SECURITY DEFINER with a pinned search_path; the member
-- always comes from auth.uid(), never from a parameter.

-- Has the caller accepted this version? False when there is no
-- member row or no agreement — the agreement table cascades
-- from members, so one existence check answers both, and a
-- signed-in account whose member row has not landed yet reads
-- a plain false instead of an error.
--
-- VERSION ALLOWLIST (both agreement RPCs): the only accepted
-- version is exactly '2026-12-10', enforced here on the server,
-- never trusted from the client — so nobody can pre-accept a
-- guessed future version or mint unbounded agreement rows.
-- Bumping the agreement copy means bumping this literal in BOTH
-- get_beta_agreement and accept_beta_agreement (in a new
-- migration) together with BETA_AGREEMENT_VERSION in
-- src/lib/betaFeedback.ts; the three must always agree.
create or replace function public.get_beta_agreement(p_version text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
    v_caller  uuid := auth.uid();
    v_version text := btrim(coalesce(p_version, ''));
begin
    if v_caller is null then
        raise exception 'beta_feedback_member_required';
    end if;
    -- Server-side allowlist: exactly the current version (see the
    -- VERSION ALLOWLIST note above; bump with the copy).
    if p_version is null or p_version <> '2026-12-10' then
        raise exception 'beta_feedback_invalid';
    end if;

    return exists (
        select 1
          from public.beta_agreements
         where member_id = v_caller
           and version = v_version
    );
end;
$$;

-- Record the caller's acceptance of a version. Idempotent: the
-- composite key absorbs a repeat (or a double tap, or two tabs)
-- and the stored accepted_at — the first acceptance, always —
-- is what comes back.
create or replace function public.accept_beta_agreement(p_version text)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
    v_caller      uuid := auth.uid();
    v_version     text := btrim(coalesce(p_version, ''));
    v_accepted_at timestamptz;
begin
    if v_caller is null
       or not exists (select 1 from public.members where id = v_caller) then
        raise exception 'beta_feedback_member_required';
    end if;
    -- Server-side allowlist: exactly the current version (see the
    -- VERSION ALLOWLIST note above; bump with the copy).
    if p_version is null or p_version <> '2026-12-10' then
        raise exception 'beta_feedback_invalid';
    end if;

    insert into public.beta_agreements (member_id, version)
    values (v_caller, v_version)
    on conflict (member_id, version) do nothing;

    select accepted_at into v_accepted_at
      from public.beta_agreements
     where member_id = v_caller
       and version = v_version;

    return v_accepted_at;
end;
$$;

-- One feedback submission. Everything is validated here even
-- though the columns check it again — the RPC owes the client
-- the stable beta_feedback_invalid token, not a constraint
-- name. The role snapshot is read from the member row, and the
-- count-then-insert runs under a per-member advisory lock so
-- parallel submissions serialize instead of racing the ceiling.
--
-- INTENTIONAL EXCEPTION (decided 2026-12-10): this RPC does NOT
-- require beta-agreement acceptance or finished onboarding —
-- only a members row, plus the rate limit. Onboarding problems
-- are exactly what beta feedback should capture, so the Settings
-- feedback door stays open before the agreement/onboarding
-- sequence that gates the app-wide pill. Not a sequencing bug.
create or replace function public.submit_beta_feedback(
    p_category  text,
    p_message   text,
    p_page_path text,
    p_locale    text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
    v_caller  uuid := auth.uid();
    v_member  record;
    v_message text := btrim(coalesce(p_message, ''), E' \t\n\r');
    v_recent  integer;
    v_today   integer;
    v_id      uuid;
begin
    if v_caller is null then
        raise exception 'beta_feedback_member_required';
    end if;
    select id, role, roles into v_member
      from public.members
     where id = v_caller;
    if not found then
        raise exception 'beta_feedback_member_required';
    end if;

    if p_category is null
       or p_category not in ('bug', 'idea', 'something_felt_off', 'thanks')
       or char_length(v_message) < 1
       or char_length(v_message) > 4000
       or p_page_path is null
       or left(p_page_path, 1) <> '/'
       or char_length(p_page_path) > 500
       or position('?' in p_page_path) > 0
       or position('#' in p_page_path) > 0
       or p_locale is null
       or p_locale not in ('en', 'es') then
        raise exception 'beta_feedback_invalid';
    end if;

    -- Serialize this member's submissions for the transaction:
    -- without the lock, two parallel calls could both count 4
    -- in the hour and both insert a fifth and sixth.
    perform pg_advisory_xact_lock(
        hashtextextended('beta_feedback:' || v_caller::text, 0)
    );

    select count(*) filter (where created_at > now() - interval '1 hour'),
           count(*)
      into v_recent, v_today
      from public.beta_feedback
     where member_id = v_caller
       and created_at > now() - interval '1 day';
    if v_recent >= 5 or v_today >= 20 then
        raise exception 'beta_feedback_rate_limited';
    end if;

    insert into public.beta_feedback (
        member_id, category, message, page_path, locale,
        member_role, member_roles
    )
    values (
        v_caller, p_category, v_message, p_page_path, p_locale,
        v_member.role, coalesce(v_member.roles, '{}'::text[])
    )
    returning id into v_id;

    return v_id;
end;
$$;

comment on function public.get_beta_agreement(text) is
    'True when the signed-in caller has accepted the given beta agreement version; false with no member row or no agreement. Added 2026-12-10.';
comment on function public.accept_beta_agreement(text) is
    'Records the signed-in member''s acceptance of a beta agreement version, idempotent; returns the stored accepted_at. Added 2026-12-10.';
comment on function public.submit_beta_feedback(text, text, text, text) is
    'Validates, rate-limits (5/hour, 20/day per member), snapshots the member''s role/roles, and stores one beta feedback submission; returns its id. Added 2026-12-10.';

revoke execute on function public.get_beta_agreement(text) from public, anon;
revoke execute on function public.accept_beta_agreement(text) from public, anon;
revoke execute on function public.submit_beta_feedback(text, text, text, text) from public, anon;
grant execute on function public.get_beta_agreement(text) to authenticated;
grant execute on function public.accept_beta_agreement(text) to authenticated;
grant execute on function public.submit_beta_feedback(text, text, text, text) to authenticated;
