-- ── Build #28: the co-parent can actually open the posting ──────────
-- Christian's "Shared with you" card was a dead end: it named nobody
-- and tapped through to nothing. The read path behind the full
-- posting view (CareNeedCard on /care-needs) is extended to the
-- co-parent — VIEWING only. No UPDATE/DELETE/INSERT policy changes
-- anywhere in this file: editing and cancelling stay with the
-- creator.
--
-- Three read gaps closed:
-- 1. care_needs — the co-parent's SELECT came only incidentally from
--    the "Connected users can view care needs" policy (an accepted
--    connection). The co_parent_member_id relationship now grants
--    the read on its own, so a shared request stays visible to the
--    co-parent even if the connection changes.
-- 2. notifications — SELECT was recipient-only (user_id = auth.uid()),
--    so the card's "Sent to" derivation (notifications the creator
--    sent for a need) returned ZERO rows even for the creator: the
--    breakout has been silently empty for everyone. The need's
--    creator and co-parent can now read the notifications tied to
--    that need. Recipient privacy is unchanged for every other
--    notification: the policy only fires when the row carries a
--    care_need_id whose need names the reader as creator/co-parent.
-- 3. interest_requests — "Family views interests for own request"
--    covered the creator only; the co-parent can now read the hands
--    raised on a shared request (still no UPDATE path for him: the
--    dismiss/restore/send actions stay with the creator).

-- 1. care_needs: explicit co-parent read.
drop policy if exists "Co-parent can view shared care needs" on public.care_needs;
create policy "Co-parent can view shared care needs"
  on public.care_needs
  for select
  to authenticated
  using (auth.uid() = co_parent_member_id);

-- 2. notifications: creator + co-parent read for need notifications.
drop policy if exists "Need creator and co-parent can view need notifications" on public.notifications;
create policy "Need creator and co-parent can view need notifications"
  on public.notifications
  for select
  to authenticated
  using (
    care_need_id is not null
    and exists (
      select 1
      from public.care_needs cn
      where cn.id = notifications.care_need_id
        and (cn.member_id = auth.uid() or cn.co_parent_member_id = auth.uid())
    )
  );

-- 3. interest_requests: co-parent read for shared requests.
drop policy if exists "Co-parent views interests for shared request" on public.interest_requests;
create policy "Co-parent views interests for shared request"
  on public.interest_requests
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.care_needs cr
      where cr.id = interest_requests.request_id
        and cr.co_parent_member_id = auth.uid()
    )
  );
