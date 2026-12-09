-- Role-based admin (2026-12-09): replace the shared-password
-- admin gate with an is_admin flag on the member row.
--
-- Why: until now the ONLY admin credential on the site was a
-- shared secret (NETLIFY_ADMIN_SECRET), typed into a password
-- form on the admin pages and sent as an x-admin-secret header
-- to every admin Netlify function. A shared password cannot be
-- revoked for one person, leaves no record of WHO approved
-- whom, and its security rests on nobody finding the pages.
-- Breada's call (2026-12-09): admin becomes a property of a
-- member account. Her breada@opeari.com account will be the
-- admin identity; breadafarrell@gmail.com stays her public
-- member profile. Every admin function now verifies the
-- caller's Supabase JWT and requires the caller's member row
-- to carry is_admin = true (netlify/functions/_lib/
-- require-admin.js); the shared secret grants nothing.
--
-- What this adds:
--   * members.is_admin boolean NOT NULL DEFAULT false — every
--     existing member reads false; nobody gains admin from
--     this migration. Grants happen one row at a time, by
--     hand, as merge-time steps recorded in the PR.
--   * member_approvals.approved_by uuid NULL REFERENCES
--     members(id) — the admin member who made the approval.
--     member_approvals.created_by keeps its existing meaning
--     (the mechanism that wrote the row, e.g.
--     'approve-waitlist-user'); approved_by is the PERSON.
--     approve-waitlist-user stamps it from the verified
--     caller's member row. Pre-existing rows read NULL.
--
-- Additive only. No backfill, no policy changes: the flag is
-- read by service-role functions, and a member reading her own
-- row (own-row RLS) seeing her own is_admin value is fine —
-- the enforcement is server-side, never the client's word.

ALTER TABLE public.members
    ADD COLUMN IF NOT EXISTS is_admin boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.members.is_admin IS
    'Role-based admin (2026-12-09): true = this member may use the admin surfaces. Enforced server-side in the admin Netlify functions via _lib/require-admin.js; never settable through the app.';

ALTER TABLE public.member_approvals
    ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES public.members(id);

COMMENT ON COLUMN public.member_approvals.approved_by IS
    'The admin member who made this approval (2026-12-09). Distinct from created_by, which names the mechanism that wrote the row. NULL for rows written before role-based admin.';
