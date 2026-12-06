-- Concierge need alert (2026-12-06): the operator hears about a
-- concierge-kind care need the moment it lands — the fix for the
-- blind queue (audit 2026-12-06, F-1 / O-01: submission fired zero
-- notifications and the need sat in a pull-only admin list).
--
-- What this adds: two triggers on public.care_needs that fire the
-- send-concierge-need-alert Netlify function via pg_net — the
-- build #41 / reliability hook shape, unchanged:
--
--   * AFTER INSERT, when the new row is a concierge kind
--     (birth_doula / postpartum_doula / night_nurse / pet_care —
--     the CONCIERGE_SERVICE_KINDS set).
--   * AFTER UPDATE OF service_type, when an edit converts a need
--     INTO a concierge kind from outside the set (the Care Needs
--     modal's edit path can switch kinds; a conversion is a new
--     concierge submission the operator has never seen). Edits
--     within the concierge set do not re-fire, and edits out of
--     it stay silent — the function re-gates on the stored row
--     regardless.
--
-- Because the hook is on the table, it covers BOTH write paths by
-- construction: the /plan page's own insert (PlanSit) and the
-- Care Needs modal's create/update (useCareNeeds). There is no
-- client call site to forget, and the browser never holds the
-- secret.
--
-- Failure discipline, identical to the reliability hook:
--   * The payload is a pointer only ({ needId }); the function
--     re-reads the row on the service role and re-gates on its
--     stored service_type.
--   * Config lives in private_config; a missing URL or secret
--     raises a WARNING and skips — the need write proceeds.
--   * The pg_net call is wrapped in an exception guard for the
--     same reason: mail can never block or fail a family's
--     submission. The admin queue is the backstop; this hook is
--     the nudge.
--
-- Out-of-band config this build adds (insert into private_config,
-- out-of-band like every prior hook; the secret is NOT new — the
-- reliability build's row and Netlify env var are reused):
--   private_config: concierge_need_alert_function_url
--       = https://opeari.com/.netlify/functions/send-concierge-need-alert
--   private_config: concierge_alert_secret = (already present)
-- Until the URL row is inserted, the triggers warn-and-skip:
-- needs save exactly as today and the queue works; only the
-- email waits on the config row.

create or replace function public.concierge_need_alert_hook()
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
          from public.private_config where key = 'concierge_need_alert_function_url';
        select value into v_secret
          from public.private_config where key = 'concierge_alert_secret';
        if v_url is null or v_secret is null then
            raise warning 'concierge-need-alert: hook config missing — skipping operator email for need %', new.id;
        else
            perform net.http_post(
                url := v_url,
                body := jsonb_build_object('needId', new.id),
                headers := jsonb_build_object(
                    'Content-Type', 'application/json',
                    'x-internal-secret', v_secret
                ),
                timeout_milliseconds := 15000
            );
        end if;
    exception when others then
        raise warning 'concierge-need-alert: hook failed for need %: %', new.id, sqlerrm;
    end;

    return new;
end;
$$;

drop trigger if exists care_needs_concierge_alert_insert on public.care_needs;
create trigger care_needs_concierge_alert_insert
    after insert on public.care_needs
    for each row
    when (new.service_type in ('birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care'))
    execute function public.concierge_need_alert_hook();

drop trigger if exists care_needs_concierge_alert_convert on public.care_needs;
create trigger care_needs_concierge_alert_convert
    after update of service_type on public.care_needs
    for each row
    when (new.service_type in ('birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care')
          and (old.service_type is null
               or old.service_type not in ('birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care')))
    execute function public.concierge_need_alert_hook();
