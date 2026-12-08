-- Caregiver referral kickoff (2026-12-07): a caregiver who joins
-- the waitlist can name a family who can refer her, and the
-- referral process starts from the signup itself.
--
-- Why: Opeari is referral-based — a caregiver's one next step
-- after the waitlist is a referral from a family she has cared
-- for. Before this build she had to discover that step and find
-- the referral form entirely on her own; the first organic
-- caregiver signups (2026-12-07) landed with no referral anywhere
-- in motion. Now the Give Care form takes an optional family
-- name + email, and this hook fires the kickoff function, which
-- emails that family a short referral request on her behalf and
-- sends her a confirmation explaining the step.
--
-- What this adds:
--   * Three additive, nullable columns on public.waitlist:
--       referrer_family_name text     — the family she named
--       referrer_family_email text    — where the request goes
--       referral_kickoff_sent_at timestamptz — the claim stamp
--         the function sets exactly once (idempotency: a replay
--         or a second call sends nothing).
--     No backfill; pre-existing rows read NULL. The form stores
--     the name/email only on the Give Care path, through the
--     garnish-with-retry insert, so signups never wait on this
--     migration.
--   * An AFTER INSERT trigger on public.waitlist, WHEN the new
--     row's role is 'caregiver', firing the
--     send-caregiver-referral-kickoff Netlify function via
--     pg_net — the PR #95 concierge-alert shape, unchanged.
--     Because the hook is on the table, every insert path is
--     covered by construction and the browser never holds the
--     secret.
--
-- Failure discipline, identical to the concierge hook:
--   * The payload is a pointer only ({ waitlistId }); the
--     function re-reads the row on the service role and re-gates
--     on its stored role before sending anything.
--   * Config lives in private_config; a missing URL or secret
--     raises a WARNING and skips — the signup proceeds.
--   * The pg_net call is exception-guarded for the same reason:
--     mail can never block or fail a caregiver's signup. The
--     admin waitlist (which shows the kickoff state per row) is
--     the backstop; this hook is the nudge.
--
-- Out-of-band config this build adds (insert into private_config
-- at merge time, out-of-band like every prior hook; the secret is
-- NOT new — the concierge/reliability build's row and Netlify env
-- var are reused):
--   private_config: caregiver_referral_kickoff_function_url
--       = https://opeari.com/.netlify/functions/send-caregiver-referral-kickoff
--   private_config: concierge_alert_secret = (already present)
-- Until the URL row is inserted, the trigger warn-and-skips:
-- caregiver signups save exactly as today; only the kickoff
-- emails wait on the config row.

alter table public.waitlist
    add column if not exists referrer_family_name text;

alter table public.waitlist
    add column if not exists referrer_family_email text;

alter table public.waitlist
    add column if not exists referral_kickoff_sent_at timestamptz;

comment on column public.waitlist.referrer_family_name is
    'Give Care waitlist only: the family the caregiver named as able to refer her. Added 2026-12-07.';

comment on column public.waitlist.referrer_family_email is
    'Give Care waitlist only: that family''s email — used for the one referral-request email and nothing else. Added 2026-12-07.';

comment on column public.waitlist.referral_kickoff_sent_at is
    'Claim stamp set once by send-caregiver-referral-kickoff when the kickoff emails go out. Added 2026-12-07.';

create or replace function public.caregiver_referral_kickoff_hook()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
declare
    v_url text;
    v_secret text;
begin
    begin
        select value into v_url
          from public.private_config where key = 'caregiver_referral_kickoff_function_url';
        select value into v_secret
          from public.private_config where key = 'concierge_alert_secret';
        if v_url is null or v_secret is null then
            raise warning 'caregiver-referral-kickoff: hook config missing — skipping kickoff emails for waitlist row %', new.id;
        else
            perform net.http_post(
                url := v_url,
                body := jsonb_build_object('waitlistId', new.id),
                headers := jsonb_build_object(
                    'Content-Type', 'application/json',
                    'x-internal-secret', v_secret
                ),
                timeout_milliseconds := 15000
            );
        end if;
    exception when others then
        raise warning 'caregiver-referral-kickoff: hook failed for waitlist row %: %', new.id, sqlerrm;
    end;

    return new;
end;
$$;

drop trigger if exists waitlist_caregiver_referral_kickoff on public.waitlist;
create trigger waitlist_caregiver_referral_kickoff
    after insert on public.waitlist
    for each row
    when (new.role = 'caregiver')
    execute function public.caregiver_referral_kickoff_hook();
