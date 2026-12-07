-- Waitlist social platform (2026-12-07): when a waitlist signup
-- says they found Opeari on social media, record WHICH platform.
--
-- Why: the operator's attribution signal. "social_media" alone
-- cannot answer "are signups finding us on Facebook, Instagram,
-- or TikTok?" — and two caregiver signups on 2026-12-07 arrived
-- via the bare 'social_media' bucket with no way to tell which
-- channel earned them. Breada asked for the split the same day.
--
-- What this adds: one additive, nullable column on public.waitlist.
--   hear_about_us_detail text — the platform value when
--   hear_about_us = 'social_media' ('facebook' | 'instagram' |
--   'tiktok' | 'nextdoor' | 'other'); null on every other branch
--   and on every pre-existing row. No backfill, no constraint:
--   the form is the only writer and it stores the value only on
--   the social branch.
--
-- Safety: the waitlist form inserts through the garnish-with-retry
-- pattern (full row, then a base-row retry if a garnish column is
-- missing), so signups keep working before this migration lands;
-- the column simply starts filling once it exists. Rehearsed on
-- staging 2026-12-07 (applied clean; a fixture social_media /
-- instagram row stored the value; all pre-existing staging rows
-- read NULL; fixture deleted).

alter table public.waitlist
    add column if not exists hear_about_us_detail text;

comment on column public.waitlist.hear_about_us_detail is
    'Social platform when hear_about_us = ''social_media'' (facebook | instagram | tiktok | nextdoor | other); null otherwise. Added 2026-12-07.';
