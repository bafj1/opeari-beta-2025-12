-- Build #38 (2026-11-29): a directed care request can never be sent
-- into a state its recipient cannot read.
--
-- The bug (proven live, the Khamarie incident): a parent sent a
-- childcare request to a sitter who was not yet her connection. The
-- send wrote the notification and the parent's card showed "Sent to —
-- Waiting", but the care_needs SELECT policy only admits the owner,
-- the co-parent, an ACCEPTED connection, or an open need posted with
-- public/caregivers visibility. The need was village_only and no
-- connection existed (the sitter had arrived through waitlist
-- approval and a temporary password, never claiming the invite), so
-- the job page returned nothing and she saw "This job could not be
-- found." Nothing in the send path ever ensured readability.
--
-- 1. ensure_connection_for_care_send(p_need_id, p_recipient_id):
--    called by the send path (sendCareRequestForNeed) before the
--    notification is written. The read policy keys on the NEED OWNER,
--    so the connection it ensures is owner <-> recipient (the sender
--    may be the owner or a co-parent with send rights). The caller
--    must pass the same gate the notifications INSERT policy already
--    enforces — care_need_send_allowed — so this grants no power the
--    sender does not already hold at send time. A direct request
--    between people who know each other IS the introduction: an
--    existing owner -> recipient row is completed to 'accepted', and
--    when no row exists in that direction one is inserted accepted.
--    (A recipient -> owner row in another state is left untouched;
--    the new accepted row is what the read policy checks.)
--
-- 2. One request notification per (recipient, need): the incident
--    also produced TWO identical care_need notifications in the same
--    second — one from the direct send, one from claim_event_invites
--    firing on the sitter's first sign-in. Neither generator checked
--    for the other. Existing duplicates are removed (earliest kept),
--    then a partial unique index enforces one copy of the job-page
--    request notification per recipient and need. The send path also
--    checks before inserting and treats a 23505 from this index as
--    "already sent", so a send/claim race resolves to one copy.
--
-- 3. clear_care_request_notifications(p_need_id, p_recipient_id):
--    the deliberate-resend companion. Once a request sits at
--    "Waiting", the parent's one recovery action is a nudge — a
--    fresh notification, not a stack. The resend path calls this
--    first (same send gate as the ensure above; the sender cannot
--    delete another member's notifications under RLS, so it runs
--    server-side) to remove the prior request notification for the
--    pair, then writes exactly one fresh copy. However many times
--    Resend is tapped, the recipient holds one request notification
--    for the need — the freshest.

create or replace function public.ensure_connection_for_care_send(p_need_id uuid, p_recipient_id uuid)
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

  select member_id into owner_id from public.care_needs where id = p_need_id;
  if owner_id is null then
    raise exception 'care need not found';
  end if;

  -- The same predicate the notifications INSERT policy enforces for
  -- a care_need send: the need's owner sending, the recipient being
  -- the owner, or a co-parent with edit/full access sending.
  if not public.care_need_send_allowed(p_need_id, me, p_recipient_id) then
    raise exception 'not allowed to send this request';
  end if;

  if p_recipient_id = owner_id then
    return;
  end if;

  -- Already readable: an accepted connection in either direction.
  if exists (
    select 1 from public.connections
    where status = 'accepted'
      and ((requester_id = owner_id and recipient_id = p_recipient_id)
        or (requester_id = p_recipient_id and recipient_id = owner_id))
  ) then
    return;
  end if;

  -- Our own outgoing row exists in another state: complete it.
  update public.connections
     set status = 'accepted', responded_at = now(), updated_at = now()
   where requester_id = owner_id and recipient_id = p_recipient_id;
  if found then
    return;
  end if;

  -- No row in our direction: the send itself is the introduction.
  insert into public.connections (requester_id, recipient_id, status)
  values (owner_id, p_recipient_id, 'accepted');
end;
$function$;

grant execute on function public.ensure_connection_for_care_send(uuid, uuid) to authenticated;

create or replace function public.clear_care_request_notifications(p_need_id uuid, p_recipient_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;

  if not public.care_need_send_allowed(p_need_id, auth.uid(), p_recipient_id) then
    raise exception 'not allowed to send this request';
  end if;

  delete from public.notifications
   where user_id = p_recipient_id
     and type = 'care_need'
     and care_need_id = p_need_id
     and link = '/jobs/' || p_need_id::text;
end;
$function$;

grant execute on function public.clear_care_request_notifications(uuid, uuid) to authenticated;

-- Dedupe: keep the earliest job-page request notification per
-- (recipient, need); later identical copies go.
delete from public.notifications n
using public.notifications earlier
where n.type = 'care_need'
  and n.care_need_id is not null
  and n.link like '/jobs/%'
  and earlier.type = 'care_need'
  and earlier.care_need_id = n.care_need_id
  and earlier.user_id = n.user_id
  and earlier.link like '/jobs/%'
  and (earlier.created_at < n.created_at
       or (earlier.created_at = n.created_at and earlier.id < n.id));

create unique index if not exists notifications_one_care_request_per_recipient
  on public.notifications (user_id, care_need_id)
  where type = 'care_need' and care_need_id is not null and link like '/jobs/%';
