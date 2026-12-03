-- Referral form update (2026-12-03): on /refer-a-nanny the
-- referrer's email becomes optional UNLESS she opts into the
-- waitlist herself — the submit-referral function enforces that
-- pairing (opt-in checked => a valid email is required; unchecked
-- => the email may be left blank). pending_referrals.referrer_email
-- has been NOT NULL since Batch 4, when the email was always
-- required; widen it so an email-less referral stores NULL rather
-- than a placeholder string.
--
-- Every reader already tolerates a missing referrer email:
--   * the conversion path in approve-waitlist-user resolves the
--     referrer's member id by email only when one is present;
--   * the display identity coalesce in 20261201002100 falls back
--     to 'name:' || lower(referrer_name) when there is no email;
--   * the waitlist attach trigger matches on the NANNY's contact,
--     never the referrer's.
alter table public.pending_referrals
    alter column referrer_email drop not null;

comment on column public.pending_referrals.referrer_email is
    'Optional since 2026-12-03: present whenever the referrer gave it, and always present when she also joined the waitlist from the referral form (the opt-in requires it).';
