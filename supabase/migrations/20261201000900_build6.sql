-- ============================================================================
-- Build #6 (2026-12-01): SHARE / REPOST + REFERRAL THROUGH THE GATE.
--
-- The growth machinery, rebuilt on Build #1's door: a referral is
-- PROVENANCE + PRIORITY, never a pass. Nothing in this migration
-- creates an account or a member row; Breada's approval (Build #1)
-- remains the only way in. What changes:
--
--   1. waitlist gains the referral as a FACT on the row:
--      referrer_member_id / referrer_waitlist_id / referrer_display
--      (the "First L." snapshot Breada's queue shows), written at
--      submission time from a resolved referral code — no longer a
--      free-text name she has to remember or trust.
--   2. resolve_referral_code(text): the anon-callable lookup the
--      waitlist form uses to turn ?ref=CODE into that fact. Codes
--      live in two places today (members.referral_code and each
--      waitlist row's own generated code); members win, then
--      waitlist rows (the attribution chain: a waitlist person's
--      code keeps pointing at them after they become a member,
--      because §5 carries the code onto the member row).
--      Returns ONLY the platform's public naming (first name +
--      last initial) and the ids the insert needs — no email, no
--      phone, nothing else about the referrer leaves the server.
--   3. Historical attach: waitlist rows that arrived through the
--      old /invite era with hear_about_us='referral_code' and a
--      referred_by that IS a resolvable code get the fact attached
--      retroactively. Free-text names are NOT guessed at.
--   4. The referral lane's credit: a BEFORE UPDATE trigger stamps
--      referral_counted_at and increments the referrer's
--      members.referral_count the first time a referred row is
--      approved — once, however the approval happens, and never
--      twice (a reset + re-approve does not recount).
--      SEMANTICS CHANGE, flagged: referral_count used to increment
--      when someone self-signed-up through /invite (the pre-gate
--      bypass this build retires). It now counts APPROVED
--      referrals — people who actually became members.
--   5. members.referral_code continuity: a BEFORE INSERT trigger
--      fills an empty code from the member's waitlist row (their
--      waitlist code becomes their member code), else generates
--      one in the established NAME-XXXX shape. Backfilled for every
--      existing member. Until now the approval function and
--      ensure_member_from_approval both left the code empty, so
--      the member invite link (which falls back to an id prefix
--      that resolves against nothing) was dead for everyone
--      approved through the new door.
--   6. get_my_referrals(): the referrer's own ledger — every
--      referral they made and its honest state, read off the
--      waitlist rows' actual status (waiting / approved /
--      not_approved) plus the email-invite lane (invited until a
--      waitlist row or a membership exists for that email).
--   7. Repost: care_needs.reposted_at + repost_care_need(uuid)
--      (owner-only, open needs) + community_need_previews()
--      re-issued with ONE change — within the same connection
--      tier and schedule fit, the freshest need (reposted_at,
--      falling back to created_at) now leads. A repost refreshes
--      the SAME row's visibility to the SAME approved audience
--      (connections + community, as the audience model already
--      defines); it never duplicates the need and never notifies
--      anyone new — the per-person resend nudge remains the
--      directed path, untouched.
--
-- Out-of-band config: none. No new secrets, no new private_config.
-- Client/function changes riding with this migration (same
-- release): Waitlist resolves + attaches the referral; the
-- member invite surfaces (InviteFriends, InvitePrompt,
-- ReferCaregiverModal's drafted message) link to
-- /waitlist?ref=CODE; /invite redirects to the waitlist carrying
-- the code (the pre-gate self-signup page is retired — Build #1's
-- gate already blocked its member insert, silently); the admin
-- queue sorts referred rows first with the referrer named;
-- get-waitlist also matches pending email invites by address so
-- a sitter referred by email is marked even if she typed the
-- waitlist address herself.
-- ============================================================================

-- ── 1 ── waitlist: the referral as a fact ────────────────────────
alter table public.waitlist
    add column if not exists referrer_member_id uuid
        references public.members(id) on delete set null,
    add column if not exists referrer_waitlist_id uuid
        references public.waitlist(id) on delete set null,
    add column if not exists referrer_display text,
    add column if not exists referral_counted_at timestamptz;

create index if not exists waitlist_referrer_member_idx
    on public.waitlist (referrer_member_id)
    where referrer_member_id is not null;

comment on column public.waitlist.referrer_display is
    'Build #6: "First L." snapshot of the referrer at submission time — what the admin queue shows. The ids beside it are the fact; this is the label.';

-- ── 2 ── generate_referral_code ──────────────────────────────────
-- The established shape (Waitlist.tsx): first name uppercased,
-- sliced to 4, X-padded, a dash, 4 characters. The suffix derives
-- from the row's own id (+ a salt the caller walks on collision),
-- so generation is deterministic and testable.
create or replace function public.generate_referral_code(
    p_first_name text, p_seed uuid, p_salt integer default 0)
returns text
language sql
immutable
set search_path to 'public'
as $$
    select rpad(
               upper(left(
                   regexp_replace(coalesce(nullif(btrim(p_first_name), ''), 'MEMB'),
                                  '[^A-Za-z]', '', 'g'),
                   4)),
               4, 'X')
           || '-'
           || upper(substr(md5(p_seed::text || ':' || p_salt::text), 1, 4));
$$;

-- ── 3 ── resolve_referral_code ───────────────────────────────────
-- Anon-callable on purpose: the waitlist form is signed-out. It
-- answers exactly one question — "whose code is this?" — with the
-- platform's public name shape and the ids the insert attaches.
create or replace function public.resolve_referral_code(p_code text)
returns table (kind text, member_id uuid, waitlist_id uuid, display text)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
    v_code text := upper(btrim(coalesce(p_code, '')));
begin
    if v_code = '' then
        return;
    end if;

    return query
    select 'member'::text, m.id, null::uuid,
           case when coalesce(m.last_name, '') = ''
                then m.first_name
                else m.first_name || ' ' || left(m.last_name, 1) || '.' end
      from public.members m
     where m.referral_code is not null
       and btrim(m.referral_code) <> ''
       and upper(m.referral_code) = v_code
     limit 1;
    if found then
        return;
    end if;

    return query
    select 'waitlist'::text, null::uuid, w.id,
           case when coalesce(w.last_name, '') = ''
                then w.first_name
                else w.first_name || ' ' || left(w.last_name, 1) || '.' end
      from public.waitlist w
     where w.referral_code is not null
       and upper(w.referral_code) = v_code
     limit 1;
end;
$$;

grant execute on function public.resolve_referral_code(text)
    to anon, authenticated;

-- ── 4 ── Historical attach ───────────────────────────────────────
-- Only the provable subset: the row itself says a code was used
-- (hear_about_us = 'referral_code') and referred_by IS that code,
-- resolving against a member or a waitlist row that is not itself.
-- REPAIRED 2026-12-02 (staging rehearsal): Postgres rejects an
-- UPDATE whose FROM clause calls a function on the update target
-- (42P10), so the codes are resolved in a CTE keyed by waitlist id
-- and the UPDATE joins the CTE — same rows, same values.
with resolved as (
    select w2.id as waitlist_row_id,
           r.member_id,
           r.waitlist_id as resolved_waitlist_id,
           r.display
      from public.waitlist w2
     cross join lateral public.resolve_referral_code(w2.referred_by) r
     where w2.hear_about_us = 'referral_code'
       and w2.referred_by is not null
       and btrim(w2.referred_by) <> ''
       and w2.referrer_member_id is null
       and w2.referrer_waitlist_id is null
       and (r.waitlist_id is null or r.waitlist_id <> w2.id)
)
update public.waitlist w
   set referrer_member_id = resolved.member_id,
       referrer_waitlist_id = resolved.resolved_waitlist_id,
       referrer_display = resolved.display
  from resolved
 where w.id = resolved.waitlist_row_id;

-- ── 5 ── referral_count: count approvals, once ───────────────────
create or replace function public.waitlist_count_referral_on_approval()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
    if new.status = 'approved'
       and old.status is distinct from 'approved'
       and new.referral_counted_at is null
       and new.referrer_member_id is not null then
        new.referral_counted_at := now();
        update public.members m
           set referral_count = coalesce(m.referral_count, 0) + 1
         where m.id = new.referrer_member_id;
    end if;
    return new;
end;
$$;

drop trigger if exists waitlist_count_referral_trg on public.waitlist;
create trigger waitlist_count_referral_trg
    before update on public.waitlist
    for each row
    execute function public.waitlist_count_referral_on_approval();

-- ── 6 ── members.referral_code continuity ────────────────────────
create or replace function public.members_fill_referral_code()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
    v_code text;
    v_salt integer := 0;
begin
    if new.referral_code is not null and btrim(new.referral_code) <> '' then
        return new;
    end if;

    -- Their waitlist code becomes their member code (the link
    -- they shared from the waitlist success screen keeps working).
    select w.referral_code into v_code
      from public.waitlist w
     where (new.waitlist_entry_id is not null and w.id = new.waitlist_entry_id)
        or lower(w.email) = lower(new.email)
     order by (w.id = new.waitlist_entry_id) desc nulls last, w.created_at asc
     limit 1;

    if v_code is not null and btrim(v_code) <> ''
       and exists (select 1 from public.members m where upper(m.referral_code) = upper(v_code)) then
        v_code := null;  -- already another member's code: generate fresh
    end if;

    if v_code is null or btrim(v_code) = '' then
        loop
            v_code := public.generate_referral_code(new.first_name, new.id, v_salt);
            exit when not exists (
                select 1 from public.members m where upper(m.referral_code) = upper(v_code))
                  and not exists (
                select 1 from public.waitlist w where upper(w.referral_code) = upper(v_code));
            v_salt := v_salt + 1;
        end loop;
    end if;

    new.referral_code := v_code;
    return new;
end;
$$;

drop trigger if exists members_fill_referral_code_trg on public.members;
create trigger members_fill_referral_code_trg
    before insert on public.members
    for each row
    execute function public.members_fill_referral_code();

-- Backfill: every existing member gets a working code, same rules.
do $$
declare
    m record;
    v_code text;
    v_salt integer;
begin
    for m in
        select id, first_name, email, waitlist_entry_id
          from public.members
         where referral_code is null or btrim(referral_code) = ''
         order by created_at asc
    loop
        v_code := null;
        select w.referral_code into v_code
          from public.waitlist w
         where (m.waitlist_entry_id is not null and w.id = m.waitlist_entry_id)
            or lower(w.email) = lower(m.email)
         order by (w.id = m.waitlist_entry_id) desc nulls last, w.created_at asc
         limit 1;

        if v_code is not null and btrim(v_code) <> ''
           and exists (select 1 from public.members x where upper(x.referral_code) = upper(v_code)) then
            v_code := null;
        end if;

        if v_code is null or btrim(v_code) = '' then
            v_salt := 0;
            loop
                v_code := public.generate_referral_code(m.first_name, m.id, v_salt);
                exit when not exists (
                    select 1 from public.members x where upper(x.referral_code) = upper(v_code))
                      and not exists (
                    select 1 from public.waitlist w where upper(w.referral_code) = upper(v_code));
                v_salt := v_salt + 1;
            end loop;
        end if;

        update public.members set referral_code = v_code where id = m.id;
    end loop;
end;
$$;

-- ── 7 ── get_my_referrals ────────────────────────────────────────
-- The referrer's ledger. States are read off reality, never off
-- the fact that a message was drafted: 'invited' = a saved email
-- referral with no waitlist row and no membership yet; 'waiting'
-- = on the waitlist, pending Breada's review; 'approved' = a
-- member (the waitlist row was approved, or the email invitee is
-- a member); 'not_approved' = the row was rejected. Names use the
-- platform shape (first name + last initial) until connected.
create or replace function public.get_my_referrals()
returns table (
    display_name text,
    contact text,
    kind text,
    state text,
    created_at timestamptz
)
language plpgsql
stable
security definer
set search_path to 'public'
as $$
declare
    v_uid uuid := auth.uid();
    v_email text;
begin
    if v_uid is null then
        return;
    end if;
    select lower(m.email) into v_email from public.members m where m.id = v_uid;

    return query
    -- Lane 1: waitlist rows carrying my referral as a fact —
    -- attached by member id, or by my own waitlist row (the chain:
    -- people I referred before I was a member myself).
    select
        case when coalesce(w.last_name, '') = ''
             then w.first_name
             else w.first_name || ' ' || left(w.last_name, 1) || '.' end,
        null::text,
        case when w.role = 'caregiver' then 'caregiver' else 'family' end,
        case w.status
            when 'approved' then 'approved'
            when 'converted' then 'approved'
            when 'rejected' then 'not_approved'
            else 'waiting'
        end,
        w.created_at
    from public.waitlist w
    where w.referrer_member_id = v_uid
       or (w.referrer_waitlist_id is not null and exists (
            select 1 from public.waitlist mine
             where mine.id = w.referrer_waitlist_id
               and v_email is not null
               and lower(mine.email) = v_email))

    union all

    -- Lane 2: email referrals (ReferCaregiverModal's saved record).
    -- A waitlist row for the same email speaks for itself — unless
    -- it is already in Lane 1, the invite's state follows the row.
    select
        case when wr.id is not null then
            case when coalesce(wr.last_name, '') = ''
                 then wr.first_name
                 else wr.first_name || ' ' || left(wr.last_name, 1) || '.' end
        end,
        inv.invitee_email,
        'caregiver'::text,
        case
            when wr.status in ('approved', 'converted') then 'approved'
            when wr.status = 'rejected' then 'not_approved'
            when wr.id is not null then 'waiting'
            when exists (select 1 from public.members mm
                          where lower(mm.email) = lower(inv.invitee_email))
                then 'approved'
            else 'invited'
        end,
        inv.created_at
    from public.invites inv
    left join public.waitlist wr
      on lower(wr.email) = lower(inv.invitee_email)
    where inv.inviter_id = v_uid
      and not exists (
            select 1 from public.waitlist attached
             where lower(attached.email) = lower(inv.invitee_email)
               and (attached.referrer_member_id = v_uid
                    or (attached.referrer_waitlist_id is not null and exists (
                        select 1 from public.waitlist mine2
                         where mine2.id = attached.referrer_waitlist_id
                           and v_email is not null
                           and lower(mine2.email) = v_email))))
    order by 5 desc;
end;
$$;

grant execute on function public.get_my_referrals() to authenticated;

-- ── 8 ── Repost: refresh, never duplicate ────────────────────────
alter table public.care_needs
    add column if not exists reposted_at timestamptz;

comment on column public.care_needs.reposted_at is
    'Build #6: the last time the owner reposted this need. community_need_previews orders by coalesce(reposted_at, created_at) within tier + schedule fit, so a repost refreshes visibility without a duplicate row.';

create or replace function public.repost_care_need(p_need_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path to 'public'
as $$
declare
    v_uid uuid := auth.uid();
    v_at timestamptz;
begin
    if v_uid is null then
        raise exception 'Unauthorized';
    end if;

    update public.care_needs n
       set reposted_at = now(),
           updated_at = now()
     where n.id = p_need_id
       and n.member_id = v_uid
       and n.status = 'open'
       and n.is_active is distinct from false
     returning n.reposted_at into v_at;

    if v_at is null then
        raise exception 'Only the family who posted an open need can repost it';
    end if;
    return v_at;
end;
$$;

grant execute on function public.repost_care_need(uuid) to authenticated;

-- ── 9 ── community_need_previews: freshness within tier ──────────
-- Re-issued whole from chunk 2 (the latest definition) with ONE
-- change, marked inline: the ORDER BY gains the freshness term.
create or replace function public.community_need_previews()
returns table (
  need_id uuid,
  parent_id uuid,
  parent_first_name text,
  parent_last_initial text,
  neighborhood text,
  kind text,
  care_type text,
  mothers_helper boolean,
  duration_type text,
  start_date date,
  end_date date,
  days_needed text[],
  cadence text,
  recur_count integer,
  start_time time,
  end_time time,
  children_display text,
  distance_miles double precision,
  tier integer,
  via_first_name text,
  via_last_initial text,
  schedule_fit boolean,
  interest_status text
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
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
    and n.member_id <> me
    and coalesce(owner.is_test, false) = me_is_test
    and dist.miles is not null
    and dist.miles <= public.community_radius_miles_for(coalesce(n.kind, n.care_type))
    and (coalesce(n.end_date, n.start_date) is null
         or coalesce(n.end_date, n.start_date) >= current_date)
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
grant execute on function public.community_need_previews() to authenticated;
