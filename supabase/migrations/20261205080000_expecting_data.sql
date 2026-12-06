-- Expecting data fix (2026-12-05 spec, approvals 1-2): persist the
-- answers the onboarding FamilyStep already collects. Today the form
-- asks "We're expecting" + timing, promises "We'll include you in
-- future matching once baby arrives," and discards both answers --
-- no column exists anywhere (spec packet:
-- expecting-card-evidence-packet-2026-12-05.md).
--
-- Additive only, safe defaults: every existing row reads "not
-- expecting." expecting_timing stores the four bucket strings the
-- form already offers, verbatim -- no new taxonomy.
-- expecting_updated_at is the family's last statement of this
-- state; the spec's 12-month staleness rule reads it.
--
-- The home card that will one day read these columns is PARKED
-- (spec Part 2). Its dismissal column
-- (expecting_card_dismissed_at) belongs to that build and is
-- deliberately NOT added here.
alter table public.members
  add column if not exists expecting boolean not null default false,
  add column if not exists expecting_timing text,
  add column if not exists expecting_updated_at timestamptz;
