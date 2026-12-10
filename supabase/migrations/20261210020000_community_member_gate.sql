-- ════════════════════════════════════════════════════════════
-- Community member gate (2026-12-09) — weekly audit S-20
-- (hidden_files/weekly-audit-2026-12-09.md, Finding 3).
--
-- Finding: the village community layer (posts, post_comments,
-- post_likes, comment_likes, post_reports) keyed its RLS
-- boundary on AUTHENTICATION, not MEMBERSHIP. Any signed-in
-- account — including approved invitees who created an auth
-- account but never completed joining (no members row; 11 such
-- accounts in production) — could read the full feed and
-- comments, and could post, comment and like. Exploitation in
-- production today: zero posts or comments authored by
-- non-member accounts, and the only auth-only accounts are the
-- invited cohort — latent, but "members-only village" was
-- UI-gated only.
--
-- Fix: a shared SECURITY DEFINER helper, public.is_member(),
-- answers "does this auth user have a members row" — the same
-- existence signal ensure_member_from_approval() already uses
-- to distinguish joined members from half-converted accounts.
-- No new flag, no new state. Every community policy below now
-- requires it, on top of its existing ownership check. Policies
-- are also normalised to role `authenticated` (the Dec 3 D-1
-- precedent in 20261203002700): anon never had a legitimate
-- path here (auth.uid() is null for anon, so the ownership
-- checks could never pass), and `authenticated` is the role
-- granted execute on the helper.
--
-- posts_with_author: a legacy view over the same posts content
-- with NO row-level security, granted to anon + authenticated —
-- it routed around the table policies entirely. The app never
-- queries it (the feed reads `posts` directly, src/api/posts.ts);
-- app-role access is revoked. service_role (operator tooling)
-- is untouched.
--
-- Untouched by design: members' own profile / settings / care
-- surfaces (a member mid-onboarding keeps everything outside
-- the community layer), service_role and definer paths, and
-- every non-community policy.
-- ════════════════════════════════════════════════════════════

-- ── 1 ── is_member() ────────────────────────────────────────
-- SECURITY DEFINER: policies evaluate this with the caller's
-- rights, and it must answer about the members table without
-- depending on the members SELECT policies (the
-- has_member_approval / is_approved_caregiver pattern).
create or replace function public.is_member(p_auth_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
    select p_auth_user_id is not null
       and exists (select 1 from public.members m where m.id = p_auth_user_id);
$$;

revoke execute on function public.is_member(uuid) from public, anon;
grant execute on function public.is_member(uuid) to authenticated, service_role;

comment on function public.is_member(uuid) is
    'S-20 (2026-12-09): true when the given auth user (default: the caller) has a members row — completed joining, not merely signed in. Gates the community layer policies.';

-- ── 2 ── posts ──────────────────────────────────────────────
drop policy "Posts are viewable by all authenticated users" on public.posts;
create policy "Posts are viewable by all authenticated users" on public.posts
    for select to authenticated
    using (public.is_member());

drop policy "Users can create own posts" on public.posts;
create policy "Users can create own posts" on public.posts
    for insert to authenticated
    with check (auth.uid() = author_id and public.is_member());

drop policy "Allow update for authors" on public.posts;
create policy "Allow update for authors" on public.posts
    for update to authenticated
    using (auth.uid() = author_id and public.is_member())
    with check (auth.uid() = author_id and public.is_member());

drop policy "Users can update own posts" on public.posts;
create policy "Users can update own posts" on public.posts
    for update to authenticated
    using (auth.uid() = author_id and public.is_member())
    with check (auth.uid() = author_id and public.is_member());

drop policy "Allow delete for authors" on public.posts;
create policy "Allow delete for authors" on public.posts
    for delete to authenticated
    using (auth.uid() = author_id and public.is_member());

drop policy "Users can delete own posts" on public.posts;
create policy "Users can delete own posts" on public.posts
    for delete to authenticated
    using (auth.uid() = author_id and public.is_member());

-- ── 3 ── post_comments ──────────────────────────────────────
drop policy "Users can view comments" on public.post_comments;
create policy "Users can view comments" on public.post_comments
    for select to authenticated
    using (public.is_member());

drop policy "Users can create comments" on public.post_comments;
create policy "Users can create comments" on public.post_comments
    for insert to authenticated
    with check (author_id = auth.uid() and public.is_member());

drop policy "Users can update own comments" on public.post_comments;
create policy "Users can update own comments" on public.post_comments
    for update to authenticated
    using (author_id = auth.uid() and public.is_member())
    with check (author_id = auth.uid() and public.is_member());

drop policy "Users can delete own comments" on public.post_comments;
create policy "Users can delete own comments" on public.post_comments
    for delete to authenticated
    using (author_id = auth.uid() and public.is_member());

-- ── 4 ── post_likes ─────────────────────────────────────────
drop policy "Users can view likes" on public.post_likes;
create policy "Users can view likes" on public.post_likes
    for select to authenticated
    using (public.is_member());

drop policy "Users can like posts" on public.post_likes;
create policy "Users can like posts" on public.post_likes
    for insert to authenticated
    with check (user_id = auth.uid() and public.is_member());

drop policy "Users can unlike posts" on public.post_likes;
create policy "Users can unlike posts" on public.post_likes
    for delete to authenticated
    using (user_id = auth.uid() and public.is_member());

-- ── 5 ── comment_likes ──────────────────────────────────────
drop policy "Users can view comment likes" on public.comment_likes;
create policy "Users can view comment likes" on public.comment_likes
    for select to authenticated
    using (public.is_member());

drop policy "Users can like comments" on public.comment_likes;
create policy "Users can like comments" on public.comment_likes
    for insert to authenticated
    with check (user_id = auth.uid() and public.is_member());

drop policy "Users can unlike comments" on public.comment_likes;
create policy "Users can unlike comments" on public.comment_likes
    for delete to authenticated
    using (user_id = auth.uid() and public.is_member());

-- ── 6 ── post_reports ───────────────────────────────────────
-- Filing a report is a community write: the reporter must be a
-- member (they can only have seen the post as one, post-fix).
drop policy "Allow insertion for reporters" on public.post_reports;
create policy "Allow insertion for reporters" on public.post_reports
    for insert to authenticated
    with check (auth.uid() = reporter_id and public.is_member());

-- ── 7 ── posts_with_author view: close the RLS bypass ───────
revoke select on public.posts_with_author from anon, authenticated;
