-- ============================================================================
-- Password security (2026-12-02): forced change on temporary passwords,
-- password rules with history, breach-corpus rejection support
-- ============================================================================
-- Breada spotted the hole (2026-12-02): a member who signs in with a
-- temporary password — every reset through Opeari's own pipe, and
-- every new account created by the approval flow — is never prompted
-- to change it. The email asks nicely; nothing in the product does.
-- A temporary password is a shared secret (it travelled by email), so
-- an account that keeps one is an account whose password exists in an
-- inbox forever. This migration is the database half of the fix:
--
--   §1  members.must_change_password — set when a temporary password
--       is issued (approval flow stamps it; §4's trigger stamps it
--       for the reset pipe), cleared only by a successful change
--       through the app's change-password function. Existing accounts
--       default to false: nobody live is retroactively flagged.
--   §2  public.password_history — the last 5 passwords per member,
--       as bcrypt hashes (pgcrypto), so a new password can be checked
--       for reuse without any plaintext ever being stored. Locked
--       down exactly like sitter_reports: RLS on, no app-role
--       policies, no app-role grants; the only doors are the two
--       service-role functions in §3.
--   §3  password_history_record / password_history_matches —
--       security-definer, service-role only. The change-password
--       Netlify function (which also runs the breach-corpus range
--       check server-side) calls these; the approval function
--       records each temporary password it issues, so a temp can
--       never be re-chosen later.
--   §4  A trigger on password_reset_requests: when a request is
--       marked processed — the runbook's step where the temporary
--       password has been set and emailed — the member is flagged
--       must-change. The reset pipe needs no code change to gain
--       the flag; marking the row is the act that issues the temp.
--
-- FILE ONLY in its build — applied to staging for rehearsal, and to
-- production when the password-security PR ships. The client and
-- function changes in the same bundle fail soft until it lands:
-- the gate check fails open (the AuthContext pattern), and the
-- history calls are best-effort.
-- ============================================================================

-- ── §1 ── The must-change flag ──────────────────────────────────────
alter table public.members
    add column if not exists must_change_password boolean not null default false;

comment on column public.members.must_change_password is
    'Password security (2026-12-02): true while the account''s current password is a temporary one issued by Opeari (approval welcome or support reset). The app routes the member to a set-your-password screen before any other surface; cleared only by a successful change through the change-password function.';

-- ── §2 ── Password history: hashes only, no client door ─────────────
create table if not exists public.password_history (
    id uuid primary key default gen_random_uuid(),
    -- Insertion order, strictly monotonic — created_at alone cannot
    -- order the window: rows written in one transaction (or one
    -- millisecond) share a timestamp, and "the last 5" must never be
    -- a coin flip. (Caught in the staging rehearsal of this file.)
    seq bigint generated always as identity,
    member_id uuid not null references public.members(id) on delete cascade,
    password_hash text not null,
    created_at timestamptz not null default now()
);

create index if not exists password_history_member_idx
    on public.password_history (member_id, seq desc);

alter table public.password_history enable row level security;
revoke all on table public.password_history from anon, authenticated;
grant all on table public.password_history to service_role;

comment on table public.password_history is
    'Password security (2026-12-02): bcrypt hashes (pgcrypto) of a member''s most recent 5 passwords, for reuse rejection. NEVER holds plaintext. RLS on, no app-role policies or grants — read and written only by the two security-definer functions below, which are service-role only. Rows die with the member (purge reaches them through the cascade).';

-- ── §3 ── The only doors: record + match, service role only ─────────
-- Record: hash the password, keep the newest 5 distinct entries.
-- A password already in the window is moved to newest rather than
-- duplicated, so the window always holds 5 distinct passwords.
create or replace function public.password_history_record(
    p_member_id uuid,
    p_password text
)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
    if p_member_id is null or p_password is null or length(p_password) = 0 then
        return;
    end if;
    delete from public.password_history
     where member_id = p_member_id
       and password_hash = extensions.crypt(p_password, password_hash);
    insert into public.password_history (member_id, password_hash)
    values (p_member_id, extensions.crypt(p_password, extensions.gen_salt('bf', 10)));
    delete from public.password_history
     where member_id = p_member_id
       and id not in (
           select id from public.password_history
            where member_id = p_member_id
            order by seq desc
            limit 5
       );
end;
$$;

-- Match: true when the candidate equals any of the member's 5 most
-- recent recorded passwords. bcrypt comparison via crypt(candidate,
-- stored_hash) — the candidate is never stored or logged.
create or replace function public.password_history_matches(
    p_member_id uuid,
    p_candidate text
)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
begin
    if p_member_id is null or p_candidate is null or length(p_candidate) = 0 then
        return false;
    end if;
    return exists (
        select 1
          from (
              select password_hash
                from public.password_history
               where member_id = p_member_id
               order by seq desc
               limit 5
          ) recent
         where recent.password_hash = extensions.crypt(p_candidate, recent.password_hash)
    );
end;
$$;

revoke execute on function public.password_history_record(uuid, text) from public, anon, authenticated;
revoke execute on function public.password_history_matches(uuid, text) from public, anon, authenticated;
grant execute on function public.password_history_record(uuid, text) to service_role;
grant execute on function public.password_history_matches(uuid, text) to service_role;

-- ── §4 ── The reset pipe flags itself ───────────────────────────────
-- The runbook processor sets the temporary password (Auth Admin API)
-- and only then marks the row processed — so the processed stamp is
-- the exact moment a temp exists on the account. Flag the member
-- here and the forced-change gate covers every reset, whoever ran
-- the queue.
create or replace function public.password_reset_requests_flag_temp()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
    if new.status = 'processed' and old.status is distinct from 'processed' then
        update public.members
           set must_change_password = true
         where lower(email) = lower(new.email);
    end if;
    return new;
end;
$$;

drop trigger if exists password_reset_requests_flag_temp on public.password_reset_requests;
create trigger password_reset_requests_flag_temp
    after update on public.password_reset_requests
    for each row execute function public.password_reset_requests_flag_temp();
