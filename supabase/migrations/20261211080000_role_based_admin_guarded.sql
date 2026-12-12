-- Role-based admin, guarded (2026-12-11): members.is_admin +
-- member_approvals.approved_by, with the write protection the
-- Dec 9 draft (#124) was missing. DO NOT apply that draft.
--
-- Why the guard is the whole point: members_update_own lets a
-- signed-in member update their own row, and authenticated holds
-- table INSERT/UPDATE. An unguarded is_admin column would let any
-- signed-in member make themselves an Opeari admin through
-- PostgREST — worse than the shared secret it replaces.
--
-- Guard design (BEFORE INSERT OR UPDATE trigger, SECURITY
-- INVOKER so current_user is the real caller):
--   * Privileged = current_user in ('service_role','postgres')
--     AND auth.uid() is null. Both halves matter: anon has no
--     uid but is not a privileged role, and a SECURITY DEFINER
--     RPC called by a signed-in member runs as its owner
--     (postgres) yet still carries that member's auth.uid(), so
--     it cannot move is_admin either.
--   * Everyone else: INSERT with is_admin = true is refused, and
--     any UPDATE that changes is_admin (grant OR clear) is
--     refused. Updates that leave it unchanged — every normal
--     profile edit — pass untouched.
--   * Raising, not silently rewriting, so a buggy client fails
--     loud instead of believing a write landed.
-- A trigger, not a column REVOKE: column grants are brittle with
-- PostgREST and future grant sweeps; the trigger holds regardless.
--
-- This is members.is_admin, the operator flag — unrelated to
-- household_members.is_admin. Additive only; nobody gains admin
-- from this migration. The sole intended grant (the
-- breada@opeari.com member row) is a separate, verified,
-- one-row production step after this lands — never in a
-- migration. MFA is a separate later change.

ALTER TABLE public.members
    ADD COLUMN IF NOT EXISTS is_admin boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.members.is_admin IS
    'Opeari operator admin (2026-12-11), not household admin. Enforced server-side in netlify/functions/_lib/require-admin.js; write-guarded by members_guard_is_admin so app roles can never set or clear it.';

ALTER TABLE public.member_approvals
    ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES public.members(id);

COMMENT ON COLUMN public.member_approvals.approved_by IS
    'The admin member who made this approval (2026-12-11). Distinct from created_by, which names the mechanism. NULL for earlier rows and for the time-boxed secret dual-auth path.';

create or replace function public.members_guard_is_admin()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
    if current_user in ('service_role', 'postgres') and auth.uid() is null then
        return new;
    end if;
    if tg_op = 'INSERT' then
        if new.is_admin then
            raise exception 'members.is_admin is managed by Opeari and cannot be set through the app';
        end if;
    elsif new.is_admin is distinct from old.is_admin then
        raise exception 'members.is_admin is managed by Opeari and cannot be changed through the app';
    end if;
    return new;
end;
$$;

drop trigger if exists members_guard_is_admin on public.members;
create trigger members_guard_is_admin
    before insert or update on public.members
    for each row execute function public.members_guard_is_admin();
