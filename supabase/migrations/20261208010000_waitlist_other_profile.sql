-- Waitlist form package (2026-12-08): one flexible profile URL,
-- and the referral columns' widened use.
--
-- Why: the waitlist form asks for LinkedIn and an Instagram
-- handle, but people keep their public presence in different
-- places — a doula's own site, a profile on another platform.
-- One flexible field catches the rest, alongside the two
-- existing fields, which stay as they are.
--
-- What this adds:
--   * One additive, nullable column on public.waitlist:
--       other_profile_url text — the URL the signup pasted.
--     No backfill; pre-existing rows read NULL. The form stores
--     it through the garnish-with-retry insert only (never in
--     the base row), so a signup never waits on this migration:
--     if the column is missing, the garnish insert fails and
--     the base-row retry saves the signup without it.
--   * Refreshed comments on referrer_family_name /
--     referrer_family_email (added 2026-12-07 for the Give Care
--     path): the form now takes a named referrer from every
--     role — a caregiver names a family who can refer her; a
--     family or both signup names someone who can vouch for
--     them — into the same two columns. The kickoff email is
--     unchanged: the waitlist trigger's WHEN clause and
--     send-caregiver-referral-kickoff both gate on
--     role = 'caregiver', so a family's named person is stored
--     for the operator's review and emailed by nobody. A
--     family-kickoff email is a separate, later build.

alter table public.waitlist
    add column if not exists other_profile_url text;

comment on column public.waitlist.other_profile_url is
    'Any role: one flexible profile/website URL from the waitlist form, alongside linkedin_url and instagram_handle. Added 2026-12-08.';

comment on column public.waitlist.referrer_family_name is
    'The person the signup named as able to refer or vouch for them (caregiver: a family who can refer her; family/both: someone who can vouch for them). Added 2026-12-07; widened to all roles 2026-12-08.';

comment on column public.waitlist.referrer_family_email is
    'That person''s email. For caregiver rows it is the address the one referral-request kickoff email goes to; for family/both rows it is stored for the operator''s review only — no email is sent. Added 2026-12-07; widened to all roles 2026-12-08.';
