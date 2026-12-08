-- ════════════════════════════════════════════════════════════
-- 20261207030000 — Referral attribution choice (Referral System
-- Phase 1, spec 2026-12-07 §§1–3)
--
-- The referral form's two consent checkboxes (share my referral /
-- show my name) become ONE choice the referring family makes:
-- how their name travels with the referral.
--
--   first_name_initial — "Erin C." (the platform standard; the
--                        form's default)
--   initials           — "E. C."
--   anonymous          — "a local family" (the referral and its
--                        words display; no name in any form)
--   private            — nothing displays publicly at all: no
--                        endorsement card, no name, and the
--                        referral is excluded from the public
--                        count. It still counts in full toward
--                        the caregiver's review and approval —
--                        the operator sees every row regardless
--                        (get-operator-stats reads the table
--                        unfiltered), because display is
--                        marketing and the vouch is vetting.
--
-- §1  pending_referrals.attribution_choice text (additive,
--     nullable, check-constrained). Backfilled from the consent
--     pair it supersedes: share+name → first_name_initial,
--     share-only → anonymous, no-share → private. Production
--     census at build time (2026-12-07): exactly ONE row exists
--     (Erin Castillo's, share+name) → first_name_initial, so no
--     live referral changes appearance. The submit function
--     keeps writing share_consent / name_display_consent derived
--     from the choice, so every legacy reader (the conversion's
--     endorsement is_visible, this function's own fallback for
--     NULL rows) keeps its meaning.
--
-- §2  endorsements.attribution_choice text (additive, nullable):
--     the conversion (approve-waitlist-user) copies the choice
--     onto the endorsement it mints, so the profile's "What
--     Others Say" card can render the referrer under the label
--     she chose instead of the raw member name. NULL = an
--     in-app endorsement or a pre-choice referral endorsement;
--     the card keeps today's rendering for those.
--
-- §3  get_referred_by: CREATE OR REPLACE. The count, the
--     headline name, and the caregiver's own referral list gain
--     a sibling: 'label', the exact string the profile line
--     renders after "Referred by". Per-referrer rules:
--       * Effective attribution per link row: the stored choice,
--         else the consent-pair mapping above (a NULL row from
--         a deploy-skew writer still reads sensibly; share-only
--         NULL rows are 'legacy_anonymous' — they count, with no
--         label, exactly as the old name-withheld rule read).
--       * A referrer COUNTS when at least one of her rows is
--         not private. In-app ledger rows always count.
--       * The label follows the MOST PRIVATE choice among her
--         rows (anonymous > initials > legacy_anonymous >
--         first_name_initial) — the old rule generalized: name
--         consent belongs to the person, not the row, so one
--         withholding still hides the name everywhere.
--       * A real name (first_name_initial) keeps the viewer
--         rule: it is handed out only to the caregiver herself
--         or a member connected to her. Initials and the
--         anonymous label are public by the family's own
--         choice, so they return to every viewer.
--       * own_referrals is UNCHANGED, verbatim: the caregiver's
--         own view of who referred her (full names and words)
--         is the established design for every consent state —
--         the choice governs what OTHER people see.
--     Grants re-stated from batch4; the function's signature
--     and security posture are unchanged.
-- ════════════════════════════════════════════════════════════

-- ── §1 ── The choice on the referral ─────────────────────────
-- (Additive only: no existing column is altered or dropped.)
alter table public.pending_referrals
    add column if not exists attribution_choice text;

do $$
begin
    if not exists (
        select 1 from pg_constraint
         where conname = 'pending_referrals_attribution_choice_check'
           and conrelid = 'public.pending_referrals'::regclass
    ) then
        alter table public.pending_referrals
            add constraint pending_referrals_attribution_choice_check
            check (attribution_choice is null or attribution_choice in
                ('first_name_initial', 'initials', 'anonymous', 'private'));
    end if;
end $$;

update public.pending_referrals
   set attribution_choice = case
       when share_consent and name_display_consent then 'first_name_initial'
       when share_consent then 'anonymous'
       else 'private'
   end
 where attribution_choice is null;

comment on column public.pending_referrals.attribution_choice is
    'Referral attribution choice (2026-12-07, migration 20261207030000): how the referring family''s name travels with the referral — first_name_initial | initials | anonymous | private. Chosen on the referral form in place of the old share/name consent pair, which the submit function still writes derived from this choice. private = nothing displays publicly (excluded from the profile count and cards); the row still counts in full toward approval and stays fully visible to the operator.';

-- ── §2 ── The choice rides into the endorsement ──────────────
alter table public.endorsements
    add column if not exists attribution_choice text;

do $$
begin
    if not exists (
        select 1 from pg_constraint
         where conname = 'endorsements_attribution_choice_check'
           and conrelid = 'public.endorsements'::regclass
    ) then
        alter table public.endorsements
            add constraint endorsements_attribution_choice_check
            check (attribution_choice is null or attribution_choice in
                ('first_name_initial', 'initials', 'anonymous', 'private'));
    end if;
end $$;

comment on column public.endorsements.attribution_choice is
    'Copied from pending_referrals at referral conversion (2026-12-07, migration 20261207030000): the attribution the referring family chose, so the profile endorsement card renders her under that label. NULL = in-app endorsement or pre-choice row; the card renders those as before.';

-- ── §3 ── get_referred_by: the label joins count and name ────
create or replace function public.get_referred_by(p_caregiver_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
    v_count integer;
    v_name text;
    v_label text;
    v_head_attr text;
    v_own jsonb := null;
begin
    if p_caregiver_id is null then
        return jsonb_build_object('count', 0, 'name', null, 'label', null, 'own_referrals', null);
    end if;

    with referrers as (
        select cr.referrer_id::text as who,
               cr.created_at,
               'first_name_initial'::text as attr,
               (m.first_name || coalesce(' ' || nullif(left(m.last_name, 1), '') || '.', '')) as display_name,
               (upper(left(m.first_name, 1)) || '.' ||
                coalesce(' ' || upper(left(m.last_name, 1)) || '.', '')) as initials_name
          from public.caregiver_referrals cr
          left join public.members m on m.id = cr.referrer_id
         where cr.caregiver_id = p_caregiver_id
        union all
        select coalesce(pr.referrer_member_id::text, 'email:' || lower(pr.referrer_email), 'name:' || lower(pr.referrer_name)),
               pr.created_at,
               case
                   when pr.attribution_choice is not null then pr.attribution_choice
                   when pr.share_consent and pr.name_display_consent then 'first_name_initial'
                   when pr.share_consent then 'legacy_anonymous'
                   else 'private'
               end,
               (split_part(pr.referrer_name, ' ', 1) ||
                coalesce(' ' || nullif(left(split_part(pr.referrer_name, ' ', 2), 1), '') || '.', '')),
               (case
                    when array_length(string_to_array(trim(pr.referrer_name), ' '), 1) >= 2
                        then upper(left(split_part(pr.referrer_name, ' ', 1), 1)) || '. ' ||
                             upper(left((string_to_array(trim(pr.referrer_name), ' '))[array_length(string_to_array(trim(pr.referrer_name), ' '), 1)], 1)) || '.'
                    else upper(left(split_part(pr.referrer_name, ' ', 1), 1)) || '.'
                end)
          from public.pending_referrals pr
         where pr.caregiver_member_id = p_caregiver_id
           and pr.status = 'converted'
    ),
    deduped as (
        -- Attribution belongs to the PERSON, not the row (the old
        -- withheld rule, generalized): the most private choice
        -- among her rows governs her label, and she counts when
        -- at least one of her rows is not private.
        select who,
               min(created_at) filter (where attr <> 'private') as first_visible_at,
               bool_or(attr <> 'private') as counts,
               case
                   when bool_or(attr = 'anonymous') then 'anonymous'
                   when bool_or(attr = 'initials') then 'initials'
                   when bool_or(attr = 'legacy_anonymous') then 'legacy_anonymous'
                   else 'first_name_initial'
               end as label_attr,
               (array_agg(display_name order by created_at))[1] as display_name,
               (array_agg(initials_name order by created_at))[1] as initials_name
          from referrers
         group by who
    ),
    visible as (
        select * from deduped where counts
    ),
    headline as (
        select * from visible order by first_visible_at, who limit 1
    )
    select (select count(*) from visible),
           (select case when h.label_attr = 'first_name_initial' then h.display_name end from headline h),
           (select case h.label_attr
                       when 'first_name_initial' then h.display_name
                       when 'initials' then h.initials_name
                       when 'anonymous' then 'a local family'
                       else null
                    end
              from headline h),
           (select h.label_attr from headline h)
      into v_count, v_name, v_label, v_head_attr
      from (select 1) one_row;

    -- The viewer half of the rule, for real names only: a name
    -- is handed out only to the caregiver herself or to a member
    -- connected to her (an accepted connection, either
    -- direction). Initials and the anonymous label are public by
    -- the family's own choice and are not gated.
    if v_head_attr = 'first_name_initial' and v_name is not null
       and auth.uid() is distinct from p_caregiver_id
       and not exists (
           select 1 from public.connections c
            where c.status = 'accepted'
              and ((c.requester_id = auth.uid() and c.recipient_id = p_caregiver_id)
                or (c.recipient_id = auth.uid() and c.requester_id = p_caregiver_id))
       ) then
        v_name := null;
        v_label := null;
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
        'label', v_label,
        'own_referrals', v_own
    );
end;
$$;

revoke execute on function public.get_referred_by(uuid) from public, anon;
grant execute on function public.get_referred_by(uuid) to authenticated, service_role;
