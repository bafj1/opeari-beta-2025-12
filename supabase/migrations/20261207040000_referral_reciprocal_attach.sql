-- ════════════════════════════════════════════════════════════
-- 20261207040000 — Reciprocal referral attach (failure class
-- M-01, "The One-Way Match" — day-after-referral audit,
-- 2026-12-07)
--
-- Batch 4 §5 built the attach in ONE direction: a trigger on
-- waitlist INSERT stamps every live pending referral whose
-- email/phone matches the new signup as attached. That covers
-- the referral-first order (Erin → Chelsea: referral 18:54,
-- signup 18:56, attached by the trigger).
--
-- The reverse order had no attach path at all: a caregiver who
-- joins the waitlist FIRST and is referred SECOND never links —
-- submit-referral.js does no waitlist lookup and no trigger
-- fired on pending_referrals insert. Melissa Pilon's referral
-- for Alexandra Hernandez (signup 17:20, referral 03:21) sat
-- pending / waitlist_id NULL, so the admin queue showed no
-- referral flag on Alexandra's row and the dashboard derived
-- her status as "Invited" (hasn't applied) — the opposite of
-- the truth, at the operator's decision point.
--
-- That order is now the main road, not an edge case: the
-- approved caregiver welcome email tells an already-waitlisted
-- caregiver to share her referral link, so waitlist-first /
-- referral-second is what the flow manufactures by default.
--
-- §1  The second door: a trigger on pending_referrals INSERT
--     walks the SAME email/phone rule the other way and stamps
--     the new referral attached to the caregiver's existing
--     waitlist row. One referral attaches to ONE row: when
--     several waitlist rows match (duplicate signups), the
--     earliest signup wins — a deterministic tiebreak, not a
--     second matching rule. Exception-safe by construction,
--     exactly like §5 of batch 4: a linking problem must never
--     break a referral submission. No schema change; no
--     member-facing copy; the existing direction, the referral
--     caps, and the claim gate are untouched.
-- ════════════════════════════════════════════════════════════

-- ── §1 ── Attach on referral submit ─────────────────────────
-- Mirror of pending_referrals_attach() (batch 4 §5), reversed:
-- when a referral is submitted for a nanny who has ALREADY
-- applied — a waitlist row whose email or phone matches the
-- referral's nanny email/phone — the referral attaches to her
-- row at once, so the operator queue flags her as referred
-- and the dashboard reads her as applied.
create or replace function public.pending_referrals_attach_waitlist()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
    v_digits text := regexp_replace(coalesce(new.nanny_phone, ''), '\D', '', 'g');
    v_waitlist_id uuid;
begin
    -- Only a live, unattached referral can attach.
    if new.status <> 'pending'
       or new.waitlist_id is not null
       or new.expires_at <= now() then
        return new;
    end if;

    -- The same email/phone rule as pending_referrals_attach(),
    -- walked the other way. Earliest matching signup wins.
    select w.id
      into v_waitlist_id
      from public.waitlist w
     where lower(w.email) = lower(new.nanny_email)
        or (
            length(v_digits) >= 10
            and length(regexp_replace(coalesce(w.phone, ''), '\D', '', 'g')) >= 10
            and right(regexp_replace(w.phone, '\D', '', 'g'), 10) = right(v_digits, 10)
        )
     order by w.created_at asc, w.id asc
     limit 1;

    if v_waitlist_id is not null then
        update public.pending_referrals
           set status = 'attached',
               waitlist_id = v_waitlist_id
         where id = new.id
           and status = 'pending'
           and waitlist_id is null;
    end if;
    return new;
exception when others then
    return new;
end;
$$;

-- Same locked-down execute posture as pending_referrals_attach().
revoke execute on function public.pending_referrals_attach_waitlist() from public, anon, authenticated;
grant execute on function public.pending_referrals_attach_waitlist() to service_role;

drop trigger if exists pending_referrals_attach_waitlist on public.pending_referrals;
create trigger pending_referrals_attach_waitlist
    after insert on public.pending_referrals
    for each row execute function public.pending_referrals_attach_waitlist();
