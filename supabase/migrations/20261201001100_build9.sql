-- Build #9 (2026-12-01): Spanish MVP pack — the language preference.
--
-- One new fact: which language a person wants Opeari in.
--   members.preferred_language  — 'en' | 'es', default 'en'. Drives
--     the sitter-critical UI surfaces (caregiver home, job detail,
--     care page essentials) and the transactional emails a member
--     receives (welcome, care request, booking confirmed, urgent,
--     cancellation), read server-side by the email functions.
--   waitlist.preferred_language — the same choice, captured on the
--     waitlist form itself ("Idioma preferido / Preferred language"),
--     because the approval + welcome flow happens BEFORE the person
--     has a member row or a Settings page. Nullable: rows that never
--     answered read as English. approve-waitlist-user copies it onto
--     the member row at approval (best-effort update, so approval
--     works identically on a database without this column).
--
-- No RLS change: both columns ride the tables' existing policies
-- (members update their own row; the waitlist insert is the public
-- form's existing insert path). No private_config keys, no Netlify
-- env — this build needs no out-of-band configuration.

alter table public.members
    add column if not exists preferred_language text not null default 'en';

alter table public.waitlist
    add column if not exists preferred_language text;

-- The value set is closed ('en' | 'es'); guard the constraint so a
-- re-run of this migration never fails on its own constraint.
do $$
begin
    if not exists (
        select 1 from pg_constraint where conname = 'members_preferred_language_check'
    ) then
        alter table public.members
            add constraint members_preferred_language_check
            check (preferred_language in ('en', 'es'));
    end if;
    if not exists (
        select 1 from pg_constraint where conname = 'waitlist_preferred_language_check'
    ) then
        alter table public.waitlist
            add constraint waitlist_preferred_language_check
            check (preferred_language is null or preferred_language in ('en', 'es'));
    end if;
end $$;
