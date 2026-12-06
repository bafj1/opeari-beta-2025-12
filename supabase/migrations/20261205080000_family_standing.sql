-- Family standing spine -- foundation only (FS-1 data + FS-2 read-time eligibility).
-- Model: files/family-standing-model-2026-12-05.md. Scope: the Dec 5, 2026
-- assessment (hidden_files/family-standing-evidence-packet-2026-12-05.md).
--
-- What this migration does:
--   * FS-1-lite: standing as data on members (three additive columns).
--     NOTHING reads these columns yet. They are bookkeeping for the January
--     queue work, not an enforcement switch.
--   * FS-2, RE-DESIGNED: standing eligibility is COMPUTED AT READ TIME by
--     get_member_standing(). There is deliberately NO trigger on sits --
--     standing machinery never writes to the session record.
--   * The discovery/book fence and the queue UI (FS-3) are PARKED and are
--     NOT built here.
--
-- SEQUENCING RULE (Breada, 2026-12-05 -- do not remove):
--   No provisional account issuance may ship before the discovery/book fence
--   exists. An account is identity; standing gates network features, never
--   login. Issuing unfenced provisional accounts would let unvetted accounts
--   browse the network -- the one failure mode this model forbids.
--
-- Vocabulary (model doc, 2026-12-05):
--   standing_tier: 'waitlist' | 'concierge' | 'member'
--     'concierge' is the provisional tier: in the pipeline, matched by hand,
--     not yet established. 'member' is full (established) standing.
--   standing_door: 'vouched' | 'session' | 'waiver'
--     How full standing was reached. NULL while a member is provisional.
--
-- Grandfathering (assessment packet, 2026-12-05): every member who exists
-- when this migration runs was admitted by Breada's own approval tap, so all
-- existing rows backfill to tier 'member', door 'waiver'. Zero behavior
-- change for every current member.

alter table public.members
  add column if not exists standing_tier text not null default 'concierge',
  add column if not exists standing_door text,
  add column if not exists standing_at timestamptz;

comment on column public.members.standing_tier is
  'Family-standing tier: waitlist | concierge (provisional) | member (established). Bookkeeping only; nothing enforces tiers yet. SEQUENCING RULE: no provisional account issuance before the discovery/book fence ships.';
comment on column public.members.standing_door is
  'How full standing was reached: vouched | session | waiver. NULL while provisional.';
comment on column public.members.standing_at is
  'When the current standing_tier took effect.';

-- Grandfather backfill: pre-existing members only. Guarded on standing_at so
-- a re-run can never promote a genuinely provisional member stamped later.
update public.members
set standing_tier = 'member',
    standing_door = 'waiver',
    standing_at = now()
where standing_at is null
  and standing_door is null;

-- FS-2 (read-time form): given a member, report their stored standing, the
-- evidence behind it, and whether the session door has been earned.
-- Pure read. Operator tooling only (service_role): standing evidence
-- includes private reflection verdicts and must never be member-readable.
--
-- Eligibility rule (assessment packet): a completed session whose OTHER
-- side's again-verdict is exactly 'yes' earns the session door -- as a
-- family, a caregiver_again = 'yes'; as a caregiver, a family_again = 'yes'.
-- The again-fields are text ('yes' | 'if_needed' | 'no'); 'if_needed' is a
-- maybe and NEVER counts toward eligibility. Any single 'yes' earns it; the
-- latest verdict is reported separately as evidence, never as an override.
create or replace function public.get_member_standing(p_member_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with m as (
    select * from public.members where id = p_member_id
  ),
  wl as (
    select w.* from public.waitlist w
    join m on w.id = m.waitlist_entry_id
  ),
  referrer as (
    select rm.id as member_id, rm.standing_tier as tier
    from public.members rm
    where rm.id = coalesce(
      (select referrer_member_id from wl),
      (select invited_by_member_id from m)
    )
  ),
  fam_sits as (
    select * from public.sits
    where family_member_id = p_member_id and status = 'completed'
  ),
  cg_sits as (
    select * from public.sits
    where caregiver_member_id = p_member_id and status = 'completed'
  ),
  latest_fam as (
    select caregiver_again from fam_sits
    order by sit_date desc nulls last, created_at desc
    limit 1
  ),
  latest_cg as (
    select family_again from cg_sits
    order by sit_date desc nulls last, created_at desc
    limit 1
  ),
  session_earned as (
    select (
      exists (select 1 from fam_sits where caregiver_again = 'yes')
      or exists (select 1 from cg_sits where family_again = 'yes')
    ) as earned
  )
  select case
    when not exists (select 1 from m) then null
    else jsonb_build_object(
      'member_id', p_member_id,
      'stored', jsonb_build_object(
        'tier', (select standing_tier from m),
        'door', (select standing_door from m),
        'at', (select standing_at from m)
      ),
      'evidence', jsonb_build_object(
        'referrer', case
          when exists (select 1 from wl) or exists (select 1 from referrer)
          then jsonb_build_object(
            'display', (select referrer_display from wl),
            'referred_by_text', (select referred_by from wl),
            'member_id', (select member_id from referrer),
            'member_tier', (select tier from referrer)
          )
          else null
        end,
        'completed_sessions_as_family', (select count(*) from fam_sits),
        'completed_sessions_as_caregiver', (select count(*) from cg_sits),
        'latest_verdict_about_family', (select caregiver_again from latest_fam),
        'latest_verdict_about_caregiver', (select family_again from latest_cg)
      ),
      'computed', jsonb_build_object(
        'session_eligible', (select earned from session_earned),
        'eligible_door', case when (select earned from session_earned) then 'session' else null end,
        'note', 'Eligibility is computed at read time from sits. Only an exact ''yes'' verdict counts; ''if_needed'' never does. This function writes nothing.'
      )
    )
  end;
$$;

revoke all on function public.get_member_standing(uuid) from public, anon, authenticated;
grant execute on function public.get_member_standing(uuid) to service_role;
