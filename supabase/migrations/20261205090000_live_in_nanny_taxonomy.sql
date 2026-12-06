-- Live-in nanny taxonomy (2026-12-05): 'live_in_nanny' joins the
-- childcare family (Breada's ruling — a regular household
-- employment arrangement, NOT the J-1 au pair program). The value
-- itself needs no schema change (every carrier column is free-form
-- text / text[]), but five database guards and one RPC enumerate
-- the childcare family by name and would silently mistreat the
-- new value without this migration:
--   * community_need_preview(s): a live-in need would vanish from
--     caregiver community previews (treated as non-childcare).
--   * get_event_invite_preview / claim_event_invites: a live-in
--     need would be refused as concierge-only.
--   * expire_invites_on_concierge_kind (trigger fn): editing a
--     need TO live_in_nanny would expire its live invites.
--   * care_needs RLS policy "Connected users can view care needs":
--     a live-in need would be invisible to connected caregivers.
--   * get_caregiver_profile_facts: the "Care I offer" display
--     whitelist would drop a live-in endorsement, and the
--     unspecified-endorsement family refinement would not see a
--     live-in-only granularity.
-- Every body below is the function's CURRENT production body
-- (verified byte-identical staging == production 2026-12-05)
-- with only the family lists extended — no logic changes.
-- One base note: get_caregiver_profile_facts below is built on
-- the post-fold body from migration 20261205070000 (the PR #85
-- fold, merged into main while this build was in flight),
-- including its DISTINCT dedupe in the paperwork aggregation —
-- this migration must not roll that back. Version 090000 keeps
-- it after both 080000 migrations that landed the same night.
-- The concierge set (birth_doula, postpartum_doula, night_nurse,
-- pet_care) is deliberately untouched everywhere: live-in needs
-- flow as childcare, never into the concierge queue.


-- 1. Profile facts RPC: offerings whitelist + family refinement
CREATE OR REPLACE FUNCTION public.get_caregiver_profile_facts(p_member_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_caller uuid := auth.uid();
    v_target record;
    v_prof record;
    v_proof_keys text[] := '{}';
    v_stated jsonb := '[]'::jsonb;
    v_documented jsonb := '[]'::jsonb;
    v_stated_count integer := 0;
    v_proven_count integer := 0;
    v_entry jsonb;
    v_name text;
    v_key text;
    v_seen text[] := '{}';
    -- Profile offerings (2026-12-05)
    v_named text[] := '{}';
    v_has_unspecified boolean := false;
    v_fam text[] := '{}';
    v_effective text[] := '{}';
    v_offerings text[] := '{}';
    -- Step 3 (doula paperwork), union body
    v_paperwork text[] := '{}';
    v_has_doula boolean := false;
BEGIN
    IF v_caller IS NULL OR p_member_id IS NULL THEN
        RETURN NULL;
    END IF;

    SELECT id, role, is_test INTO v_target
      FROM public.members
     WHERE id = p_member_id;
    IF NOT FOUND OR v_target.role NOT IN ('caregiver', 'both') THEN
        RETURN NULL;
    END IF;

    -- The members_preview row rule for test accounts: a test
    -- caregiver's facts are visible only to herself and to other
    -- test accounts, never to real members.
    IF COALESCE(v_target.is_test, false) AND v_caller <> p_member_id THEN
        IF NOT EXISTS (SELECT 1 FROM public.members me WHERE me.id = v_caller AND COALESCE(me.is_test, false)) THEN
            RETURN NULL;
        END IF;
    END IF;

    SELECT hourly_rate, rate_basis_children, transportation,
           years_experience, age_groups, education, certifications,
           languages, service_type, service_interests, doula_paperwork,
           due_window
      INTO v_prof
      FROM public.caregiver_profiles
     WHERE user_id = p_member_id;

    SELECT COALESCE(array_agg(cert_key), '{}')
      INTO v_proof_keys
      FROM public.caregiver_certification_documents
     WHERE user_id = p_member_id;

    v_stated := COALESCE(v_prof.certifications, '[]'::jsonb);
    IF jsonb_typeof(v_stated) <> 'array' THEN
        v_stated := jsonb_build_array(v_stated);
    END IF;

    FOR v_entry IN SELECT * FROM jsonb_array_elements(v_stated) LOOP
        v_name := CASE
            WHEN jsonb_typeof(v_entry) = 'string' THEN v_entry #>> '{}'
            WHEN jsonb_typeof(v_entry) = 'object' THEN v_entry ->> 'name'
            ELSE NULL
        END;
        IF v_name IS NULL OR btrim(v_name) = '' THEN
            CONTINUE;
        END IF;
        v_key := btrim(regexp_replace(lower(v_name), '[^a-z0-9]+', '_', 'g'), '_');
        IF v_key = '' OR v_key = ANY (v_seen) THEN
            CONTINUE;
        END IF;
        v_seen := v_seen || v_key;
        v_stated_count := v_stated_count + 1;
        IF v_key = ANY (v_proof_keys) THEN
            v_proven_count := v_proven_count + 1;
            v_documented := v_documented || jsonb_build_array(v_entry);
        END IF;
    END LOOP;

    -- Step 3: the paperwork facts leave only in canonical shape,
    -- and the offering gate is computed here so the raw
    -- service_interests array never travels to another member.
    SELECT COALESCE(array_agg(x ORDER BY array_position(
               ARRAY['provides_receipts', 'hsa_fsa_paperwork', 'employer_benefits', 'medi_cal_enrolled'], x)), '{}')
      INTO v_paperwork
      FROM (SELECT DISTINCT x
              FROM unnest(COALESCE(v_prof.doula_paperwork, '{}'::text[])) AS x
             WHERE x = ANY (ARRAY['provides_receipts', 'hsa_fsa_paperwork', 'employer_benefits', 'medi_cal_enrolled'])) AS deduped;

    v_has_doula :=
        COALESCE(v_prof.service_type, '') IN ('birth_doula', 'postpartum_doula', 'night_nurse')
        OR COALESCE(v_prof.service_interests, '{}'::text[]) && ARRAY['birth_doula', 'postpartum_doula', 'night_nurse'];

    -- Profile offerings (2026-12-05): the display list for the
    -- "Care I offer" row, computed here so the rule lives in one
    -- place. Only VISIBLE endorsements count (a referral whose
    -- referrer declined to share unlocks no public display).
    -- An endorsement naming offerings contributes exactly those;
    -- an unspecified one ('{}') contributes the childcare family
    -- — the historical default — refined by the caregiver's own
    -- stated granularity when she gave one.
    SELECT COALESCE(array_agg(DISTINCT s), '{}')
      INTO v_named
      FROM public.endorsements e, unnest(e.services) AS s
     WHERE e.recipient_id = p_member_id
       AND COALESCE(e.is_visible, true);

    SELECT EXISTS (
        SELECT 1 FROM public.endorsements e
         WHERE e.recipient_id = p_member_id
           AND COALESCE(e.is_visible, true)
           AND cardinality(e.services) = 0
    ) INTO v_has_unspecified;

    v_effective := v_named;
    IF v_has_unspecified THEN
        SELECT COALESCE(array_agg(x), '{}')
          INTO v_fam
          FROM (
            SELECT 'babysitting' AS x
             WHERE 'babysitting' = ANY (COALESCE(v_prof.service_interests, '{}'::text[]))
            UNION ALL
            SELECT 'nanny' AS x
             WHERE 'nanny' = ANY (COALESCE(v_prof.service_interests, '{}'::text[]))
            UNION ALL
            SELECT 'live_in_nanny' AS x
             WHERE 'live_in_nanny' = ANY (COALESCE(v_prof.service_interests, '{}'::text[]))
          ) q;
        IF cardinality(v_fam) = 0 THEN
            v_fam := ARRAY['babysitting', 'nanny'];
        END IF;
        v_effective := v_effective || v_fam;
    END IF;

    FOREACH v_key IN ARRAY ARRAY['babysitting', 'nanny', 'live_in_nanny', 'birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care'] LOOP
        IF v_key = ANY (v_effective) THEN
            v_offerings := v_offerings || v_key;
        END IF;
    END LOOP;

    RETURN jsonb_build_object(
        'hourly_rate', CASE WHEN v_prof.hourly_rate IS NULL THEN NULL ELSE to_jsonb(v_prof.hourly_rate::numeric) END,
        'rate_basis_children', v_prof.rate_basis_children,
        'transportation', v_prof.transportation,
        'years_experience', v_prof.years_experience,
        'age_groups', COALESCE(to_jsonb(v_prof.age_groups), '[]'::jsonb),
        'education', v_prof.education,
        'languages', COALESCE(to_jsonb(v_prof.languages), '[]'::jsonb),
        'certifications', v_documented,
        'proof_cert_keys', to_jsonb(v_proof_keys),
        'stated_cert_count', v_stated_count,
        'proven_cert_count', v_proven_count,
        'service_type', v_prof.service_type,
        'has_doula_offering', v_has_doula,
        'doula_paperwork', COALESCE(to_jsonb(v_paperwork), '[]'::jsonb),
        'offerings', to_jsonb(v_offerings),
        'due_window', v_prof.due_window
    );
END;
$function$;

-- community_need_preview: childcare family list extended (1 site(s))
CREATE OR REPLACE FUNCTION public.community_need_preview(p_need_id uuid)
 RETURNS TABLE(need_id uuid, parent_id uuid, parent_first_name text, parent_last_initial text, neighborhood text, kind text, care_type text, mothers_helper boolean, duration_type text, start_date date, end_date date, days_needed text[], cadence text, recur_count integer, start_time time without time zone, end_time time without time zone, children_display text, hourly_rate numeric, distance_miles double precision, tier integer, via_first_name text, via_last_initial text, need_status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  me_is_test boolean;
  me_zip text;
begin
  if me is null then
    return;
  end if;
  if not public.is_approved_caregiver(me) then
    return;
  end if;
  select coalesce(m.is_test, false), public.member_zip(me)
    into me_is_test, me_zip
    from public.members m where m.id = me;

  return query
  select
    n.id,
    n.member_id,
    owner.first_name,
    left(owner.last_name, 1),
    case when owner.privacy_show_location then owner.neighborhood else null end,
    n.kind,
    n.care_type,
    n.mothers_helper,
    n.duration_type,
    n.start_date,
    n.end_date,
    n.days_needed,
    n.cadence,
    n.recur_count,
    n.start_time,
    n.end_time,
    public.children_ages_only(n.children_display),
    n.hourly_rate,
    dist.miles,
    t.tier,
    via_m.first_name,
    case when via_m.id is null then null else left(via_m.last_name, 1) end,
    n.status
  from public.care_needs n
  join public.members owner on owner.id = n.member_id
  cross join lateral (
    select public.zip_distance_miles(me_zip, public.member_zip(n.member_id)) as miles
  ) dist
  cross join lateral (
    select public.connection_tier(me, n.member_id) as tier
  ) t
  left join public.members via_m
    on t.tier = 2 and via_m.id = public.mutual_connection(me, n.member_id)
  where n.id = p_need_id
    and n.visibility = 'community'
    and coalesce(n.service_type, 'childcare') in ('childcare', 'babysitting', 'nanny', 'live_in_nanny')
    and n.member_id <> me
    and coalesce(owner.is_test, false) = me_is_test
    and me_zip is not null
    and dist.miles is not null
    and dist.miles <= public.community_radius_miles_for(coalesce(n.kind, n.care_type))
    -- BATCH 2: the backups' head-start, same line as browse.
    and (n.community_opens_at is null or n.community_opens_at <= now());
end;
$function$;

-- community_need_previews: childcare family list extended (1 site(s))
CREATE OR REPLACE FUNCTION public.community_need_previews()
 RETURNS TABLE(need_id uuid, parent_id uuid, parent_first_name text, parent_last_initial text, neighborhood text, kind text, care_type text, mothers_helper boolean, duration_type text, start_date date, end_date date, days_needed text[], cadence text, recur_count integer, start_time time without time zone, end_time time without time zone, children_display text, distance_miles double precision, tier integer, via_first_name text, via_last_initial text, schedule_fit boolean, interest_status text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me uuid := auth.uid();
  me_is_test boolean;
  me_zip text;
begin
  if me is null then
    return;
  end if;
  if not public.is_approved_caregiver(me) then
    return;
  end if;
  select coalesce(m.is_test, false), public.member_zip(me)
    into me_is_test, me_zip
    from public.members m where m.id = me;
  if me_zip is null then
    return; -- no home zip on file: distance cannot be established
  end if;

  return query
  select
    n.id,
    n.member_id,
    owner.first_name,
    left(owner.last_name, 1),
    case when owner.privacy_show_location then owner.neighborhood else null end,
    n.kind,
    n.care_type,
    n.mothers_helper,
    n.duration_type,
    n.start_date,
    n.end_date,
    n.days_needed,
    n.cadence,
    n.recur_count,
    n.start_time,
    n.end_time,
    public.children_ages_only(n.children_display),
    dist.miles,
    t.tier,
    via_m.first_name,
    case when via_m.id is null then null else left(via_m.last_name, 1) end,
    fit.schedule_fit,
    ir.status
  from public.care_needs n
  join public.members owner on owner.id = n.member_id
  cross join lateral (
    select public.zip_distance_miles(me_zip, public.member_zip(n.member_id)) as miles
  ) dist
  cross join lateral (
    select public.connection_tier(me, n.member_id) as tier
  ) t
  left join public.members via_m
    on t.tier = 2 and via_m.id = public.mutual_connection(me, n.member_id)
  cross join lateral (
    select case
      when exists (
        select 1
        from public.caregiver_profiles cp
        where cp.user_id = me
          and cp.availability_days is not null
          and cardinality(cp.availability_days) > 0
          and n.days_needed is not null
          and cardinality(n.days_needed) > 0
          and exists (
            select 1
            from unnest(cp.availability_days) ad
            join unnest(n.days_needed) nd
              on lower(left(btrim(ad), 3)) = lower(left(btrim(nd), 3))
          )
      ) then true else false end as schedule_fit
  ) fit
  left join public.interest_requests ir
    on ir.request_id = n.id and ir.caregiver_id = me
  where n.visibility = 'community'
    and n.status = 'open'
    and n.is_active is distinct from false
    and coalesce(n.service_type, 'childcare') in ('childcare', 'babysitting', 'nanny', 'live_in_nanny')
    and n.member_id <> me
    and coalesce(owner.is_test, false) = me_is_test
    and dist.miles is not null
    and dist.miles <= public.community_radius_miles_for(coalesce(n.kind, n.care_type))
    and (coalesce(n.end_date, n.start_date) is null
         or coalesce(n.end_date, n.start_date) >= current_date)
    -- BATCH 2: the backups' head-start — a reopened community
    -- need stays out of browse until its opening instant.
    and (n.community_opens_at is null or n.community_opens_at <= now())
    and coalesce(ir.status, '') not in ('accepted', 'declined', 'dismissed')
    and not exists (
      select 1 from public.sits s
      where s.care_need_id = n.id and s.caregiver_member_id = me
    )
    and not exists (
      select 1 from public.notifications dn
      where dn.user_id = me and dn.type = 'care_need' and dn.care_need_id = n.id
    )
  order by t.tier asc, fit.schedule_fit desc,
    coalesce(n.reposted_at, n.created_at) desc, dist.miles asc, n.start_date asc nulls last;
end;
$function$;

-- get_event_invite_preview: childcare family list extended (1 site(s))
CREATE OR REPLACE FUNCTION public.get_event_invite_preview(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  inv public.event_invites;
  need public.care_needs;
  inviter public.members;
  kids text;
begin
  select * into inv from public.event_invites where token = p_token;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  -- BATCH 1 (item 4): an expired invite answers exactly like an
  -- unknown token — the landing page shows its unavailable state
  -- and nothing about the need leaks past the date.
  if inv.expires_at is not null and inv.expires_at <= now() then
    return jsonb_build_object('found', false);
  end if;

  select * into need from public.care_needs where id = inv.care_need_id;

  -- Caretaker-services (2026-12-05): a concierge-kind need is
  -- matched by hand — an invite tied to one answers exactly like
  -- an unknown token, so nothing about the need leaks.
  if coalesce(need.service_type, 'childcare') not in ('childcare', 'babysitting', 'nanny', 'live_in_nanny') then
    return jsonb_build_object('found', false);
  end if;

  select * into inviter from public.members where id = inv.inviter_member_id;

  kids := nullif(need.children_display, '');
  if kids is null and need.notes_for_caregiver is not null then
    kids := nullif(substring(need.notes_for_caregiver from 'Children:\s*([^\n;]+)'), '');
  end if;
  -- Wave 1: ages only leave the server on this pre-acceptance,
  -- anon-readable surface — never the names inside the raw line.
  kids := public.children_ages_only(kids);

  return jsonb_build_object(
    'found', true,
    'status', inv.status,
    'inviter_name', case
      when inviter.first_name is null then 'A neighbor'
      when coalesce(inviter.last_name, '') = '' then inviter.first_name
      else inviter.first_name || ' ' || left(inviter.last_name, 1) || '.'
    end,
    'inviter_first_name', coalesce(inviter.first_name, 'Your host'),
    'children_display', kids,
    'neighborhood', inviter.neighborhood,
    'kind', need.kind,
    'care_type', need.care_type,
    'title', need.title,
    'hourly_rate', need.hourly_rate,
    'start_date', need.start_date,
    'end_date', need.end_date,
    'start_time', need.start_time,
    'end_time', need.end_time,
    'duration_type', need.duration_type,
    'days_needed', need.days_needed,
    'cadence', need.cadence
  );
end;
$function$;

-- claim_event_invites: childcare family list extended (1 site(s))
CREATE OR REPLACE FUNCTION public.claim_event_invites(p_token text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  me public.members;
  inv record;
  need public.care_needs;
  inviter public.members;
  claimed_count integer := 0;
  sched text;
  kids text;
  body text;
  ntitle text;
  v_token record;
begin
  if auth.uid() is null then
    return 0;
  end if;

  select * into me from public.members where id = auth.uid();
  if not found then
    return 0;
  end if;

  for inv in
    select * from public.event_invites
    where status in ('pending', 'sent')
      -- BATCH 1 (item 4): expired invites no longer claim.
      and (expires_at is null or expires_at > now())
      -- BUILD #1: contact match is now the ONLY lane — a presented
      -- token no longer substitutes for it.
      and (
        lower(btrim(contact)) = lower(me.email)
        or (
          me.phone is not null
          and length(regexp_replace(contact, '\D', '', 'g')) >= 10
          and regexp_replace(contact, '\D', '', 'g') = regexp_replace(me.phone, '\D', '', 'g')
        )
      )
  loop
    select * into need from public.care_needs where id = inv.care_need_id;
    if not found then
      continue;
    end if;
    -- Caretaker-services (2026-12-05): a concierge-kind need is
    -- matched by the Opeari team by hand — it is never claimed into
    -- a request. The invite is retired (expired in place, the
    -- vocabulary the Batch 1 expiry already uses) so it cannot
    -- fire later either.
    if coalesce(need.service_type, 'childcare') not in ('childcare', 'babysitting', 'nanny', 'live_in_nanny') then
      update public.event_invites
        set expires_at = now(), updated_at = now()
        where id = inv.id;
      continue;
    end if;
    select * into inviter from public.members where id = inv.inviter_member_id;

    kids := nullif(need.children_display, '');
    if kids is null and need.notes_for_caregiver is not null then
      kids := nullif(substring(need.notes_for_caregiver from 'Children:\s*([^\n;]+)'), '');
    end if;
    -- Wave 1: the claim notification is a pre-acceptance surface —
    -- ages only, never names (the client generator already does this;
    -- the definer path now matches it).
    kids := coalesce(public.children_ages_only(kids), 'the kids');

    if need.start_date is not null then
      sched := to_char(need.start_date, 'Dy, Mon FMDD');
      if need.start_time is not null and need.end_time is not null then
        sched := sched || ' • ' || to_char(need.start_time, 'FMHH:MI AM') || ' – ' || to_char(need.end_time, 'FMHH:MI AM');
      end if;
    else
      sched := '';
    end if;

    ntitle := case
      when coalesce(need.title, '') <> '' then 'New childcare request: ' || need.title
      else 'New childcare request'
    end;

    body := coalesce(inviter.first_name, 'A neighbor')
      || case when coalesce(inviter.last_name, '') <> '' then ' ' || left(inviter.last_name, 1) || '.' else '' end
      || ' sent you a childcare request for ' || kids
      || case when sched <> '' then ' — ' || sched else '' end
      || case when need.hourly_rate is not null then ' · $' || to_char(need.hourly_rate, 'FM999990.##') || '/hr' else '' end
      || '.';

    insert into public.notifications (user_id, type, title, body, from_user_id, care_need_id, link)
    values (me.id, 'care_need', ntitle, body, inv.inviter_member_id, need.id, '/village');

    update public.event_invites
      set status = 'claimed', claimed_by_member_id = me.id, claimed_at = now(), updated_at = now()
      where id = inv.id;

    claimed_count := claimed_count + 1;
  end loop;

  -- BUILD #1: the fail-soft mismatch signal. Nothing was claimed
  -- for the presented token, and a live invite carries it — its
  -- contact belongs to someone else.
  if claimed_count = 0 and p_token is not null then
    select ei.status, ei.expires_at into v_token
      from public.event_invites ei
     where ei.token = p_token;
    if found and v_token.status in ('pending', 'sent')
       and (v_token.expires_at is null or v_token.expires_at > now()) then
      return -1;
    end if;
  end if;

  return claimed_count;
end;
$function$;

-- expire_invites_on_concierge_kind: childcare family list extended (2 site(s))
CREATE OR REPLACE FUNCTION public.expire_invites_on_concierge_kind()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if coalesce(old.service_type, 'childcare') in ('childcare', 'babysitting', 'nanny', 'live_in_nanny')
     and coalesce(new.service_type, 'childcare') not in ('childcare', 'babysitting', 'nanny', 'live_in_nanny') then
    update public.event_invites
      set expires_at = now(), updated_at = now()
      where care_need_id = new.id
        and status in ('pending', 'sent')
        and (expires_at is null or expires_at > now());
  end if;
  return new;
end;
$function$;

-- 7. care_needs RLS policy: connected caregivers can view
-- childcare-family needs — live-in included.
ALTER POLICY "Connected users can view care needs" ON public.care_needs
  USING ((COALESCE(service_type, 'childcare'::text) = ANY (ARRAY['childcare'::text, 'babysitting'::text, 'nanny'::text, 'live_in_nanny'::text])) AND (EXISTS ( SELECT 1
   FROM connections
  WHERE ((connections.status = 'accepted'::text) AND (((connections.requester_id = auth.uid()) AND (connections.recipient_id = care_needs.member_id)) OR ((connections.recipient_id = auth.uid()) AND (connections.requester_id = care_needs.member_id)))))));
