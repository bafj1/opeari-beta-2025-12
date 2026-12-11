# Introductions (pilot, 2026-12-11, held)

Email-first qualification happens elsewhere. The actual introduction is
private in Opeari, after review and mutual permission. No matching
engine, discovery, scores, payments, or global flag: `member_matches`
is untouched. Access is per-member (`introduction_pilot_members`),
enforced in the RPCs — caller AND other party must both be pilot.

## Staged reveal

| Stage | Member sees | Never in the payload |
|---|---|---|
| Not pilot / anon / third member | Nothing (RPC returns no cards; anon has no execute) | Everything |
| Pending | First name + last initial, neighborhood label if their privacy allows, distance band, bio/experience/ages/languages, recommendations (first name + initial, attribution honored), confirmed rate/minimum, availability, care-need summary (caregiver seat), why | Email, phone, address, exact ZIP, coordinates, child names (age groups + count only), the other side's answer |
| One side yes | Yes-sider: warm waiting state. Other side: unchanged card, no notice, no pressure | Who said yes |
| Decline / withdrawn | Generic closed card, both sides | Who declined, profile |
| Mutual yes | Full name per privacy setting; accepted connection created by this consent (no cold re-request); warm "we'll help you plan next" | Contact/address via this RPC (existing connected surfaces govern) |
| Mutual + `introductions_session_ready` | Family gets Plan care together (`/plan?sitter=…`, already connected) | — |

## Gate
`introductions_session_ready` defaults **false**. Flip only after the
#141 arrival fix is live, the incident procedure exists, and safety
readiness is signed off. Until then no request/session path is offered.

## Notices
In-app notification to both sides on creation and on mutual yes.
One-sided yes and decline notify nobody. Email is deliberately not
wired: the existing email function requires a member JWT; a
service-role email path needs its own reviewed build.

## Order / conflicts
Migration `20261211040000` is additive, new functions only; it does not
replace `get_my_introductions()` (#148 owns that, plus Matches.tsx /
lib/matches.ts / get-match-console — none touched here). AdminMatches
(#151) untouched; operator page is separate. #141 files untouched.
Spanish strings are in-house, pending human review.
