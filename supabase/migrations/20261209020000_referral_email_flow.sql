-- ════════════════════════════════════════════════════════════
-- 20261209020000 — Referral email flow fixes (2026-12-09)
--
-- Source: referral email flow audit, 2026-12-09
-- (files/referral-email-flow-2026-12-09.md). Breada authorized
-- production for this build the same day: a real referral was
-- about to come through the flow.
--
-- Two additive, nullable stamp columns on public.pending_referrals:
--
--   referrer_emailed_at timestamptz — set by submit-referral
--     when the referrer thank-you email actually sends. Until
--     now the thank-you was the one send in the lifecycle with
--     no delivery record: for the two referrers who left an
--     email there was no way to prove from data that it fired.
--     The stamp makes the send auditable, exactly like
--     emailed_at does for the caregiver invite. It changes no
--     send semantics (still one thank-you per stored referral).
--
--   nudge_emailed_at timestamptz — the claim stamp for the new
--     caregiver follow-up nudge (netlify/functions/
--     send-referral-nudge.js, a daily Netlify scheduled
--     function). One nudge per caregiver email, ever: the
--     function claims by stamping ALL of her live pending rows
--     in one update before sending, so a second referrer
--     arriving later can never re-arm it. Attach, conversion,
--     or a waitlist signup before the send suppresses it
--     permanently (the selection only reads status = 'pending'
--     rows with no waitlist row for the email).
--
-- Plus a partial index supporting the nudge's daily scan.
--
-- Additive only: no existing column, row, or behavior changes.
-- Pre-existing rows read NULL for both stamps.
-- ════════════════════════════════════════════════════════════

alter table public.pending_referrals
    add column if not exists referrer_emailed_at timestamptz;

alter table public.pending_referrals
    add column if not exists nudge_emailed_at timestamptz;

comment on column public.pending_referrals.referrer_emailed_at is
    'Set by submit-referral when the referrer thank-you email sends successfully. The delivery record for the thank-you (previously log-only). Added 2026-12-09.';

comment on column public.pending_referrals.nudge_emailed_at is
    'Claim stamp for the caregiver follow-up nudge: set on ALL of a caregiver''s live pending rows by send-referral-nudge before its one send. Added 2026-12-09.';

create index if not exists pending_referrals_nudge_scan_idx
    on public.pending_referrals (created_at)
    where status = 'pending' and nudge_emailed_at is null;
