-- ════════════════════════════════════════════════════════════
-- 20261208040000 — The waitlist connection step ("Who's your
-- person?") + the internal review-priority view (Breada's
-- approval, 2026-12-08).
--
-- §1–§3  Three additive columns on public.waitlist:
--
--   connection_type text — the signup's answer to "Who's your
--     person?", one of:
--       'referring_caretaker'  I want to refer a caretaker. The
--                              referral itself is a normal
--                              pending_referrals record, created
--                              through the existing submit-referral
--                              door (same caps, same emails, same
--                              attach triggers) — this column is
--                              only the signup's stated intent.
--       'known_by_member'      Someone in Opeari knows me; their
--                              name is in connection_person_name.
--       'no_connection_yet'    I don't know anyone yet — the row
--                              is flagged for Breada's personal
--                              review (needs_personal_review).
--     NULL means the step was skipped. Skipping is a supported
--     answer, never an error and never a penalty state.
--
--   connection_person_name text — path (b)'s free-text name.
--     Deliberately separate from referrer_family_name: that
--     column is the vouch/kickoff mechanism (a person Opeari
--     may contact; for caregivers it fires the referral-request
--     email). This column is a stated connection only — nobody
--     is contacted because of it. Two fields, two meanings, one
--     control each.
--
--   needs_personal_review boolean not null default false —
--     true exactly when connection_type = 'no_connection_yet'
--     (the app sets both in the same garnish insert). A routing
--     flag for the operator, NOT a demotion: see §4's tenure
--     rule, which keeps these rows climbing.
--
-- §4  public.waitlist_review_priority — an internal view over
--     PENDING waitlist rows that gives Breada's approval queue
--     a documented, explainable order. It changes nothing about
--     approval itself: no auto-approval, no auto-decline, no
--     member ever sees it (service-role only, revoked below).
--
--     THE PRIORITY RULE, as implemented:
--
--     priority_score =
--         3 × verified_caregiver_referrals
--       + 1 × verified_family_referrals
--       + 2   if the signup arrived through a resolved referral
--             link (referrer_member_id / referrer_waitlist_id set
--             by resolve_referral_code — a fact, not a claim)
--       + 1   if the signup named a connection (the connection
--             step's path (b) name, or the vouch block's name)
--       + tenure_weeks (1 per full week waiting, capped at 4)
--
--     "Verified referrals" — referrals this person MADE that
--     actually landed:
--       * a pending_referrals record they submitted (matched by
--         referrer email) whose status is 'attached' (the
--         caretaker joined the waitlist) or 'converted' (it
--         became an endorsement). A referral still 'pending'
--         counts for NOTHING — the referred person has not
--         joined yet, so there is nothing to reward.
--       * waitlist signups that arrived through their referral
--         code and resolved back to their row
--         (referrer_waitlist_id). A referred signup whose role
--         is 'caregiver' or 'both' counts as a CAREGIVER
--         referral (they brought care capacity); 'family'
--         counts as a family referral.
--     The two sources are unioned and deduped BY REFERRED
--     PERSON (lowercased email; a person reachable both ways
--     counts once, as a caregiver referral if either source
--     says caregiver). Self-referrals never count: a referral
--     whose referred email equals the referrer's email is
--     excluded in both sources.
--
--     Caregiver referrals weigh 3× family referrals because
--     supply is the constraint: a family that brings a
--     caretaker gives the whole village something scarce.
--
--     "Nobody yet" rows are never permanently bottom-ranked:
--     tenure points accrue to every row equally, so a
--     personal-review row that has waited four weeks carries
--     +4 — more than a fresh referred signup's arrival bonus —
--     and interleaves with the standard lane over time. The
--     view also exposes review_lane ('personal_review' when
--     needs_personal_review) so the operator can work that
--     lane oldest-first whenever she chooses; the suggested
--     combined order is priority_score desc, created_at asc.
--
--     Suggested queue query (what the operator reads):
--       select * from public.waitlist_review_priority
--        order by priority_score desc, created_at asc;
--
-- Composition: this migration is PURELY ADDITIVE. It creates
-- three columns and one new view; it does not create, replace,
-- or drop any function, trigger, or existing object, so there
-- is no function body to compose against anything. It composes
-- safely after 20261208020000 (PR #115) and 20261208030000
-- (PR #116) and after every migration on main — the timestamp
-- sorts last in every merge order, and none of those migrations
-- touch the waitlist columns or views named here. The Waitlist
-- page writes the new columns through its established
-- garnish-with-retry insert, so the app also runs correctly
-- against a database where this migration has not landed yet.
--
-- Rehearsed on staging (kuqiukfyenuyxkwnttcb) 2026-12-08:
-- columns, constraint, view math (verified / deduped /
-- self-excluded / tenure), and the anon lockdown below were
-- all exercised with synthetic rows before this file shipped.
-- ════════════════════════════════════════════════════════════

-- ── §1 ── connection_type ───────────────────────────────────
alter table public.waitlist
    add column if not exists connection_type text;

do $$
begin
    if not exists (
        select 1 from pg_constraint
         where conname = 'waitlist_connection_type_check'
           and conrelid = 'public.waitlist'::regclass
    ) then
        alter table public.waitlist
            add constraint waitlist_connection_type_check
            check (connection_type is null or connection_type in
                ('referring_caretaker', 'known_by_member', 'no_connection_yet'));
    end if;
end;
$$;

comment on column public.waitlist.connection_type is
    'Waitlist connection step (2026-12-08): the signup''s answer to "Who''s your person?" — referring_caretaker (a pending_referrals record was also created through submit-referral), known_by_member (name in connection_person_name), no_connection_yet (needs_personal_review set). NULL = step skipped.';

-- ── §2 ── connection_person_name ────────────────────────────
alter table public.waitlist
    add column if not exists connection_person_name text;

comment on column public.waitlist.connection_person_name is
    'Waitlist connection step (2026-12-08): free-text name of the person in Opeari who knows this signup (connection_type = known_by_member). A stated connection only — nobody is contacted because of this field. Distinct from referrer_family_name, which is the vouch/kickoff contact.';

-- ── §3 ── needs_personal_review ─────────────────────────────
alter table public.waitlist
    add column if not exists needs_personal_review boolean not null default false;

comment on column public.waitlist.needs_personal_review is
    'Waitlist connection step (2026-12-08): true when the signup said "I don''t know anyone yet" (connection_type = no_connection_yet). Routes the row to Breada''s personal review. A routing flag, not a penalty — see waitlist_review_priority''s tenure rule.';

-- ── §4 ── The review-priority view ──────────────────────────
create or replace view public.waitlist_review_priority as
with referrals_made as (
    -- One row per (referrer, referred person): the union of both
    -- verified-referral sources, deduped by referred email with
    -- caregiver winning ties (bool_or on the caregiver flag).
    select referrer_email,
           referred_email,
           bool_or(is_caregiver) as is_caregiver
      from (
        -- Source 1: caretaker referrals this person submitted
        -- that landed — attached (caretaker joined) or converted
        -- (became an endorsement). Still-'pending' referrals are
        -- NOT verified: the caretaker has not joined.
        select lower(w.email) as referrer_email,
               lower(pr.nanny_email) as referred_email,
               true as is_caregiver
          from public.pending_referrals pr
          join public.waitlist w
            on lower(w.email) = lower(pr.referrer_email)
         where pr.status in ('attached', 'converted')
           and pr.nanny_email is not null
           and pr.referrer_email is not null
           and lower(pr.nanny_email) <> lower(pr.referrer_email)
        union all
        -- Source 2: signups that arrived through this person's
        -- referral code and resolved back to their waitlist row.
        select lower(w.email) as referrer_email,
               lower(w2.email) as referred_email,
               (w2.role in ('caregiver', 'both')) as is_caregiver
          from public.waitlist w
          join public.waitlist w2
            on w2.referrer_waitlist_id = w.id
         where w2.id <> w.id
           and lower(w2.email) <> lower(w.email)
      ) both_sources
     group by referrer_email, referred_email
),
referral_counts as (
    select referrer_email,
           count(*) filter (where is_caregiver) as verified_caregiver_referrals,
           count(*) filter (where not is_caregiver) as verified_family_referrals
      from referrals_made
     group by referrer_email
)
select
    w.id,
    w.created_at,
    w.first_name,
    w.last_name,
    w.email,
    w.role,
    w.status,
    w.zip_code,
    w.connection_type,
    w.connection_person_name,
    w.needs_personal_review,
    case when w.needs_personal_review
         then 'personal_review' else 'standard' end as review_lane,
    (w.referrer_member_id is not null
        or w.referrer_waitlist_id is not null) as arrived_via_referral,
    w.referrer_display,
    coalesce(rc.verified_caregiver_referrals, 0) as verified_caregiver_referrals,
    coalesce(rc.verified_family_referrals, 0) as verified_family_referrals,
    least(4, floor(extract(epoch from (now() - w.created_at)) / 604800)::int) as tenure_weeks,
    ( coalesce(rc.verified_caregiver_referrals, 0) * 3
    + coalesce(rc.verified_family_referrals, 0) * 1
    + case when w.referrer_member_id is not null
                 or w.referrer_waitlist_id is not null
           then 2 else 0 end
    + case when w.connection_person_name is not null
                 or w.referrer_family_name is not null
           then 1 else 0 end
    + least(4, floor(extract(epoch from (now() - w.created_at)) / 604800)::int)
    ) as priority_score
  from public.waitlist w
  left join referral_counts rc
    on rc.referrer_email = lower(w.email)
 where w.status = 'pending';

comment on view public.waitlist_review_priority is
    'Internal approval-queue ordering (2026-12-08). Pending waitlist rows with an explainable priority_score: 3 per verified caregiver referral, 1 per verified family referral (verified = the referred person actually joined; deduped by referred email; self-referrals excluded), +2 arrived via a resolved referral link, +1 named a connection, +1 per week waiting capped at 4 so no-connection rows are never permanently bottom-ranked. A review aid only — it approves and declines nobody. Suggested order: priority_score desc, created_at asc. Service-role only.';

-- The view reads the waitlist table with the view owner's
-- rights, so it must never be reachable by anon/authenticated:
-- it is the operator's queue, full stop (the same data the
-- admin-secret-gated get-waitlist function serves).
revoke all on public.waitlist_review_priority from public, anon, authenticated;
grant select on public.waitlist_review_priority to service_role;
