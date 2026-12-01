-- Build #39 (2026-11-29): the end-of-care summary becomes shareable.
--
-- The summary is the shareable moment of the whole product: a parent
-- sends it to friends, they love it, they ask what it is. Until now
-- the summary lived only behind a login, so "sharing" meant a
-- screenshot. This migration gives each booking an optional,
-- parent-created public share token for its summary:
--
--   sits.summary_share_token        — 64-hex bearer token, NULL until
--                                     the parent creates a share link;
--                                     NULL again after revoke.
--   sits.summary_share_created_at   — when the current link was made.
--
-- create_summary_share(p_sit_id): only the booking's parent
-- (sits.family_member_id) may create. Idempotent — an existing token
-- is returned unchanged, so re-tapping Share never rotates a link
-- already sent to friends. revoke_summary_share(p_sit_id): same
-- parent-only gate; nulls both columns, killing the link.
--
-- The token itself is the only credential. The public payload is
-- composed server-side by the shared-summary Netlify function, which
-- validates the token with the service role and returns a curated
-- subset (child first names, sitter first name + last initial, date
-- and times, the day's highlights, short-lived signed photo URLs) —
-- never the address, health details, care notes, or contact info,
-- none of which leave through this path. The columns ride the sits
-- row, so the parent's own page reads the current link state from
-- the row it already loads.

alter table public.sits
  add column if not exists summary_share_token text,
  add column if not exists summary_share_created_at timestamptz;

create unique index if not exists sits_summary_share_token_unique
  on public.sits (summary_share_token)
  where summary_share_token is not null;

create or replace function public.create_summary_share(p_sit_id uuid)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  owner_id uuid;
  existing text;
  new_token text;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  select family_member_id, summary_share_token
    into owner_id, existing
    from public.sits
   where id = p_sit_id;

  if owner_id is null then
    raise exception 'care session not found';
  end if;

  if owner_id <> me then
    raise exception 'only the parent can share this summary';
  end if;

  if existing is not null then
    return existing;
  end if;

  new_token := encode(extensions.gen_random_bytes(32), 'hex');

  update public.sits
     set summary_share_token = new_token,
         summary_share_created_at = now(),
         updated_at = now()
   where id = p_sit_id;

  return new_token;
end;
$function$;

grant execute on function public.create_summary_share(uuid) to authenticated;

create or replace function public.revoke_summary_share(p_sit_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  me uuid := auth.uid();
  owner_id uuid;
begin
  if me is null then
    raise exception 'not authenticated';
  end if;

  select family_member_id into owner_id
    from public.sits
   where id = p_sit_id;

  if owner_id is null then
    raise exception 'care session not found';
  end if;

  if owner_id <> me then
    raise exception 'only the parent can share this summary';
  end if;

  update public.sits
     set summary_share_token = null,
         summary_share_created_at = null,
         updated_at = now()
   where id = p_sit_id;
end;
$function$;

grant execute on function public.revoke_summary_share(uuid) to authenticated;
