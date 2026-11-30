-- Build #53 (2026-11-30): summary share-link VIEW TRACKING.
--
-- The founder shared the first summary link with friends and got
-- silence back — and had no way to tell "never opened" from "opened
-- and shrugged." Those need opposite responses, so the share link
-- now reports its own views to the parents.
--
-- Design (deliberately minimal and honest):
--   public.sit_summary_share_stats — one row per booking:
--     view_count     — how many times the CURRENT share link's
--                      summary payload has been served to a browser.
--     last_viewed_at — the most recent such view.
--   A counter + timestamp, not per-view rows: we cannot know WHO
--   viewed (the link is a bearer token by design, build #39), and
--   we do not try to identify viewers — no IPs, no user agents, no
--   fingerprints are stored. The number answers exactly one
--   question: did anyone open it, and when last.
--
-- What counts as a view (enforced in the shared-summary Netlify
-- function, the only writer):
--   * a direct browser fetch of the payload for a token that
--     resolves to a real booking. Invalid/revoked tokens count
--     nothing (the function only calls the recorder after the
--     booking resolves).
--   * NOT the link-preview path: shared-summary-meta invokes the
--     payload handler in-process to compose Open Graph tags for
--     iMessage/social unfurls, and tags that call as internal —
--     an unfurl is not a person reading the summary.
--   * NOT obvious crawlers: the function also skips the count when
--     the fetching user agent identifies as a bot/crawler/preview
--     renderer.
--
-- Who can read the stats (RLS): ONLY the booking's two parents —
-- the creator (sits.family_member_id) and the co-parent
-- (sits.co_parent_member_id). The caregiver does not see them (the
-- count is the parents' distribution signal, not a sitter metric),
-- and no one else can read the row at all. The stats live in their
-- own table rather than as columns on sits precisely so this holds:
-- the caregiver can read her sits row, so columns there would leak
-- the count to her through the API even if the UI hid it.
--
-- Writes: none for anon/authenticated. The count moves only through
-- record_summary_share_view (security definer, execute granted to
-- service_role alone — the Netlify function calls it after
-- validating the token), and the row's lifecycle is owned by the
-- build #39 share functions, replaced below:
--   create_summary_share — minting a NEW token resets the stats
--     (the count describes the current link); returning an existing
--     token leaves them untouched.
--   revoke_summary_share — deletes the stats row with the link.

CREATE TABLE public.sit_summary_share_stats (
  sit_id uuid NOT NULL,
  view_count integer DEFAULT 0 NOT NULL,
  last_viewed_at timestamp with time zone,
  CONSTRAINT sit_summary_share_stats_pkey PRIMARY KEY (sit_id),
  CONSTRAINT sit_summary_share_stats_sit_id_fkey FOREIGN KEY (sit_id) REFERENCES public.sits(id) ON DELETE CASCADE,
  CONSTRAINT sit_summary_share_stats_view_count_check CHECK ((view_count >= 0))
);

ALTER TABLE public.sit_summary_share_stats ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.sit_summary_share_stats TO authenticated;

CREATE POLICY "Parents can read summary share stats"
  ON public.sit_summary_share_stats FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM public.sits s
    WHERE s.id = sit_summary_share_stats.sit_id
      AND (s.family_member_id = auth.uid()
        OR s.co_parent_member_id = auth.uid())
  ));

-- The recorder: one atomic increment per call. Security definer so
-- the service-role caller needs no table write grant; execute is
-- revoked from everyone but service_role, so no signed-in member
-- can inflate a count.
CREATE OR REPLACE FUNCTION public.record_summary_share_view(p_sit_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.sit_summary_share_stats (sit_id, view_count, last_viewed_at)
  VALUES (p_sit_id, 1, now())
  ON CONFLICT (sit_id) DO UPDATE
    SET view_count = sit_summary_share_stats.view_count + 1,
        last_viewed_at = now();
END;
$function$;

REVOKE EXECUTE ON FUNCTION public.record_summary_share_view(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.record_summary_share_view(uuid) FROM anon;
REVOKE EXECUTE ON FUNCTION public.record_summary_share_view(uuid) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.record_summary_share_view(uuid) TO service_role;

-- Build #39's share functions, replaced so the stats row follows
-- the link's lifecycle. Bodies are the build #39 originals plus the
-- stats lines marked "build #53".
CREATE OR REPLACE FUNCTION public.create_summary_share(p_sit_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  me uuid := auth.uid();
  owner_id uuid;
  existing text;
  new_token text;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  SELECT family_member_id, summary_share_token
    INTO owner_id, existing
    FROM public.sits
   WHERE id = p_sit_id;

  IF owner_id IS NULL THEN
    RAISE EXCEPTION 'care session not found';
  END IF;

  IF owner_id <> me THEN
    RAISE EXCEPTION 'only the parent can share this summary';
  END IF;

  IF existing IS NOT NULL THEN
    RETURN existing;
  END IF;

  new_token := encode(extensions.gen_random_bytes(32), 'hex');

  UPDATE public.sits
     SET summary_share_token = new_token,
         summary_share_created_at = now(),
         updated_at = now()
   WHERE id = p_sit_id;

  -- build #53: a new link starts its view count from zero.
  INSERT INTO public.sit_summary_share_stats (sit_id, view_count, last_viewed_at)
  VALUES (p_sit_id, 0, NULL)
  ON CONFLICT (sit_id) DO UPDATE
    SET view_count = 0, last_viewed_at = NULL;

  RETURN new_token;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.create_summary_share(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_summary_share(p_sit_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  me uuid := auth.uid();
  owner_id uuid;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'not authenticated';
  END IF;

  SELECT family_member_id INTO owner_id
    FROM public.sits
   WHERE id = p_sit_id;

  IF owner_id IS NULL THEN
    RAISE EXCEPTION 'care session not found';
  END IF;

  IF owner_id <> me THEN
    RAISE EXCEPTION 'only the parent can share this summary';
  END IF;

  UPDATE public.sits
     SET summary_share_token = NULL,
         summary_share_created_at = NULL,
         updated_at = now()
   WHERE id = p_sit_id;

  -- build #53: no link, no stats.
  DELETE FROM public.sit_summary_share_stats WHERE sit_id = p_sit_id;
END;
$function$;

GRANT EXECUTE ON FUNCTION public.revoke_summary_share(uuid) TO authenticated;

-- Backfill: bookings that already carry a live share link (the
-- Nov 29 booking among them) start at zero — views before this
-- build were never counted, and the count must not pretend
-- otherwise.
INSERT INTO public.sit_summary_share_stats (sit_id, view_count, last_viewed_at)
SELECT id, 0, NULL
  FROM public.sits
 WHERE summary_share_token IS NOT NULL
ON CONFLICT (sit_id) DO NOTHING;
