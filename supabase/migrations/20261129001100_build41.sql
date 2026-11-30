-- Build #41: the end-of-care summary emails fire server-side.
--
-- Before this build, the ONLY summary-email path was the sitter's
-- browser: submitSummary in SitPage fired both parent emails
-- un-awaited, each carrying her own Supabase access token. Since
-- build #27 the mail function hard-rejects tokens the auth server
-- won't validate, so a care day that ended hours after sign-in (the
-- normal case — a frozen phone webview, a 1-hour token lifetime)
-- silently lost both emails: the summary stored, the in-app
-- notifications landed, and the emails 401'd into a phone console.
--
-- Now the send hangs off the data, not the device: a trigger on the
-- sits status -> 'completed' transition calls the send-summary-email
-- Netlify function via pg_net, gated by an internal secret the
-- browser never sees. The function loads the booking on the service
-- role and sends the existing summary email to both parents.
--
-- The secret VALUE is inserted into private_config out-of-band (and
-- set as the function's SUMMARY_EMAIL_SECRET env var) — it never
-- appears in this repo.

create extension if not exists pg_net;

-- Idempotency stamp: set by the function once the pair has been
-- sent, so a status flip-flop or a manual re-invoke can never
-- double-send a family their summary.
alter table public.sits
    add column if not exists summary_emails_sent_at timestamptz;

-- Private server-side config (summary-email function URL + internal
-- secret). RLS is on with NO policies and grants revoked: anon and
-- authenticated can neither read nor write it. Only the table owner,
-- SECURITY DEFINER functions owned by that role, and the service
-- role can reach it.
create table if not exists public.private_config (
    key text primary key,
    value text not null
);
alter table public.private_config enable row level security;
revoke all on table public.private_config from anon, authenticated;

create or replace function public.fire_summary_email()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
declare
    v_url text;
    v_secret text;
begin
    select value into v_url from public.private_config where key = 'summary_email_function_url';
    select value into v_secret from public.private_config where key = 'summary_email_secret';
    if v_url is null or v_secret is null then
        raise warning 'build41: summary email config missing - skipping send for booking %', new.id;
        return new;
    end if;
    perform net.http_post(
        url := v_url,
        body := jsonb_build_object('sitId', new.id),
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-internal-secret', v_secret
        ),
        timeout_milliseconds := 15000
    );
    return new;
exception when others then
    -- A failed email hook must never block completing care.
    raise warning 'build41: summary email hook failed for booking %: %', new.id, sqlerrm;
    return new;
end;
$$;

drop trigger if exists sits_summary_email_trigger on public.sits;
create trigger sits_summary_email_trigger
    after update of status on public.sits
    for each row
    when (new.status = 'completed'
          and old.status is distinct from 'completed'
          and new.summary_emails_sent_at is null)
    execute function public.fire_summary_email();
