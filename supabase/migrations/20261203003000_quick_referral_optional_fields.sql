-- Quick referral door (2026-12-03): the /refer-a-nanny form's
-- 20-second core needs only the nanny's name, ONE contact (email
-- or phone), the referrer's name, and 1–3 strength tags. Three
-- columns blocked storing that partial row; this relaxes exactly
-- those three NOT NULLs and nothing else:
--
--   * nanny_email — a phone-only referral has no email. Every
--     reader tolerates NULL: the attach trigger's email branch
--     simply doesn't fire (its phone branch still matches her
--     when she applies), the approval conversion matches attached
--     rows by waitlist_id (its email fallback just skips a
--     phoneless match), the per-nanny cap keys on the phone for
--     such rows, and the operator email prints "Not provided".
--   * duration — optional detail now. No reader requires it.
--   * note — optional detail now. Conversion copies it into
--     endorsements.text and caregiver_referrals.note, both
--     nullable; the nanny email omits its "wrote a few words"
--     paragraph when there is no note.
--
-- children_ages / strength_tags keep their NOT NULL + '{}'
-- default: the handler always writes both (ages may be empty).
alter table public.pending_referrals alter column nanny_email drop not null;
alter table public.pending_referrals alter column duration drop not null;
alter table public.pending_referrals alter column note drop not null;

comment on column public.pending_referrals.nanny_email is
    'Nullable since 20261203003000: a quick referral may carry only her phone.';
comment on column public.pending_referrals.duration is
    'Nullable since 20261203003000: optional detail on the quick referral door.';
comment on column public.pending_referrals.note is
    'Nullable since 20261203003000: optional detail on the quick referral door.';
