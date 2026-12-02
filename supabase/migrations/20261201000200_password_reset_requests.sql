-- ============================================================================
-- Password reset requests (2026-12-01): the support-reset front door
-- ============================================================================
-- Emailed auth links are broken vendor-side (Supabase ticket
-- SU-574355): magic links and password-reset links deliver but can
-- never verify, so the vendor "Forgot password?" email flow strands
-- people at a dead link. Breada's call (2026-12-01): hide the vendor
-- flow and run recovery through Opeari itself. A request lands in
-- this table; support — an automated agent run following
-- hidden_files/password-reset-runbook.md — sets a temporary password
-- server-side via the Auth Admin API and emails it through Opeari's
-- own Resend pipe (From: Opeari Support <support@opeari.com>), the
-- Khamarie-rescue pattern of 2026-11-29 productized. The member then
-- signs in with the temporary password and changes it in Settings.
--
-- This migration is FILE ONLY in its build — it is applied at ship
-- time, and the client changes in the same bundle (the Login panel,
-- the /forgot-password page) fail soft until it lands: the insert
-- errors and the panel shows a plain try-again message that points
-- at support@opeari.com.
--
-- Security shape:
--   * anon + authenticated may INSERT only. A BEFORE INSERT trigger
--     normalizes the email and forces every bookkeeping column to
--     its default, so a stored request carries an email address and
--     nothing a caller chose.
--   * NO select / update / delete for anon or authenticated — no
--     policies grant them, and the grants are revoked below so no
--     future policy slip can expose the queue. Reads and processing
--     are service-role only.
--   * Nothing about a request reveals whether the email belongs to
--     an account: the insert behaves identically either way, the
--     in-app confirmation is identical either way, and the processor
--     sends email only to an address that has an account — to that
--     address itself. No enumeration, no third-party delivery.
-- ============================================================================

create table if not exists public.password_reset_requests (
    id uuid primary key default gen_random_uuid(),
    email text not null,
    requested_at timestamptz not null default now(),
    processed_at timestamptz,
    status text not null default 'pending'
        check (status in ('pending', 'processed', 'no_account', 'rate_limited')),
    processed_by text
);

-- The processor's two reads: the pending queue, oldest first; and one
-- email's recent history for the 24-hour rate-limit check (at most
-- one processed reset per account per 24 hours — a processed reset
-- replaces the account's password, so repeats are a lockout weapon
-- if left unchecked; see the runbook).
create index if not exists password_reset_requests_queue_idx
    on public.password_reset_requests (status, requested_at);
create index if not exists password_reset_requests_email_idx
    on public.password_reset_requests (email, requested_at desc);

-- A request is an email address and nothing else: normalize it, and
-- force the bookkeeping columns to their defaults whatever the
-- caller supplied.
create or replace function public.password_reset_requests_sanitize()
returns trigger
language plpgsql
as $$
begin
    new.email := lower(btrim(new.email));
    new.requested_at := now();
    new.processed_at := null;
    new.status := 'pending';
    new.processed_by := null;
    return new;
end;
$$;

drop trigger if exists password_reset_requests_sanitize on public.password_reset_requests;
create trigger password_reset_requests_sanitize
    before insert on public.password_reset_requests
    for each row execute function public.password_reset_requests_sanitize();

alter table public.password_reset_requests enable row level security;

-- Insert only, with a sane email shape. (The trigger normalizes case
-- and whitespace; this check rejects anything that is not plainly an
-- email address before it can land.)
drop policy if exists "Anyone may request a password reset" on public.password_reset_requests;
create policy "Anyone may request a password reset"
    on public.password_reset_requests for insert to anon, authenticated
    with check (
        email is not null
        and length(btrim(email)) between 5 and 254
        and btrim(email) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    );

-- Processing is service-role only (the waitlist "Admin full access"
-- pattern).
drop policy if exists "Admin full access" on public.password_reset_requests;
create policy "Admin full access"
    on public.password_reset_requests for all to service_role
    using (true) with check (true);

-- Belt and braces on top of RLS: app roles hold INSERT and nothing
-- else on this table.
revoke select, update, delete on table public.password_reset_requests from anon, authenticated;
grant insert on table public.password_reset_requests to anon, authenticated;
grant all on table public.password_reset_requests to service_role;
