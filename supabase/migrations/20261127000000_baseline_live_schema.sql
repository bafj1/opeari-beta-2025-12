-- ============================================================================
-- Opeari v1 rebuild — BASELINE: live public schema of the main project
-- ============================================================================
-- Generated 2026-11-27 from the live Supabase project
--   opeari-beta-2025-12 (ref ycrxnejxvdghseygrnve)
-- by querying information_schema / pg_catalog (pg_get_constraintdef,
-- pg_get_indexdef, pg_get_viewdef, pg_get_functiondef, pg_policies).
--
-- This file DOCUMENTS the current live state so the schema is reproducible
-- from the repo for the first time. It has NOT been applied anywhere and is
-- not expected to be run against the live project (the objects already
-- exist there). It is ordered so it could run on an empty database:
-- extensions -> tables -> comments -> constraints -> indexes -> views ->
-- functions -> triggers -> RLS -> policies.
--
-- Known reconstruction limits (see repo schema audit 2026-11-27):
--  * FK definitions are reproduced exactly as pg_get_constraintdef returns
--    them; references to tables in the public schema are unqualified and
--    assume search_path includes public (the Supabase default). References
--    to auth.users are schema-qualified in the source definitions.
--  * GRANTs / object ownership / column-level privileges are not captured.
--  * Extensions pg_stat_statements and supabase_vault are platform-managed
--    on Supabase and are noted, not recreated, below.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Extensions
-- ----------------------------------------------------------------------------
-- plpgsql: built in (pg_catalog).
-- pg_stat_statements (extensions schema) and supabase_vault (vault schema)
-- are enabled by the Supabase platform and are not recreated here.
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;


-- ----------------------------------------------------------------------------
-- Tables (23)
-- ----------------------------------------------------------------------------

CREATE TABLE public.care_needs (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  member_id uuid NOT NULL,
  area_bucket text NOT NULL,
  care_type text NOT NULL,
  days_needed text[] DEFAULT '{}'::text[],
  time_windows text[] DEFAULT '{}'::text[],
  age_bands text[] DEFAULT '{}'::text[],
  start_timeframe text,
  pay_band text,
  requirements text[] DEFAULT '{}'::text[],
  notes_for_caregiver text,
  visibility text DEFAULT 'village_only'::text NOT NULL,
  status text DEFAULT 'open'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  name text,
  is_active boolean DEFAULT false,
  also_open_to text[] DEFAULT '{}'::text[],
  duration_type text DEFAULT 'ongoing'::text,
  start_date date,
  end_date date,
  start_time time without time zone,
  end_time time without time zone
);

CREATE TABLE public.caregiver_profiles (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  first_name text,
  last_name text,
  email text,
  phone text,
  zip_code text,
  avatar_url text,
  role_type text,
  years_experience text,
  age_groups text[],
  bio text,
  availability_type text,
  schedule_notes text,
  status text DEFAULT 'pending'::text,
  background_check_status text DEFAULT 'not_started'::text,
  verified_at timestamp with time zone,
  hourly_rate text,
  logistics text[],
  referrals jsonb,
  secondary_roles text[],
  certifications jsonb DEFAULT '[]'::jsonb,
  availability_days text[] DEFAULT '{}'::text[] NOT NULL,
  availability_blocks text[] DEFAULT '{}'::text[] NOT NULL,
  special_availability text[] DEFAULT '{}'::text[] NOT NULL,
  rate_tiers text[] DEFAULT '{}'::text[] NOT NULL,
  transportation text DEFAULT 'none'::text NOT NULL,
  languages text[] DEFAULT '{}'::text[] NOT NULL,
  education text
);

CREATE TABLE public.caregiver_referrals (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  caregiver_id uuid NOT NULL,
  referrer_id uuid NOT NULL,
  note text,
  relationship text DEFAULT 'personal'::text,
  rating integer,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.comment_likes (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  comment_id uuid NOT NULL,
  user_id uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.connections (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  requester_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  status text DEFAULT 'pending'::text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  responded_at timestamp with time zone
);

CREATE TABLE public.content_reports (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  reporter_id uuid NOT NULL,
  post_id uuid,
  comment_id uuid,
  reported_user_id uuid,
  reason text NOT NULL,
  description text,
  status text DEFAULT 'pending'::text,
  reviewed_at timestamp with time zone,
  reviewed_by uuid,
  action_taken text,
  created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.conversations (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  participant_1 uuid NOT NULL,
  participant_2 uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.endorsements (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  endorser_id uuid,
  endorser_name text,
  recipient_email text,
  recipient_id uuid,
  rating integer,
  relationship text[],
  note text,
  source text DEFAULT 'referral'::text,
  invite_id uuid,
  is_visible boolean DEFAULT true,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  author_id uuid,
  text text DEFAULT ''::text
);

CREATE TABLE public.interest_requests (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  request_id uuid NOT NULL,
  caregiver_id uuid NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.invites (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  inviter_id uuid NOT NULL,
  invitee_email text NOT NULL,
  status text DEFAULT 'pending'::text,
  created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.kids (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  name text DEFAULT ''::text NOT NULL,
  birth_year integer,
  notes text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  birthday date,
  gender text,
  display_name boolean DEFAULT true,
  personality_notes text DEFAULT ''::text,
  first_name text,
  last_name text,
  birth_month integer,
  weight_range text,
  allergies text[] DEFAULT '{}'::text[],
  allergy_notes text,
  special_needs text,
  favorite_foods text,
  nap_schedule text,
  bedtime text,
  daily_routines text,
  show_name boolean DEFAULT true
);

CREATE TABLE public.members (
  id uuid NOT NULL,
  email text NOT NULL,
  first_name text NOT NULL,
  last_name text NOT NULL,
  phone text,
  zip_code text,
  address text,
  role text NOT NULL,
  num_kids integer,
  kids_ages integer[],
  care_types text[],
  schedule_preferences text,
  bio text,
  profile_complete boolean DEFAULT false,
  waitlist_entry_id uuid,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  also_open_to text[],
  situation text,
  timeline text,
  neighborhood text,
  schedule_flexible boolean DEFAULT false,
  caregiver_work_types text[],
  ready_to_start boolean,
  user_intent text,
  vetting_required boolean DEFAULT false NOT NULL,
  vetting_status text DEFAULT 'not_required'::text NOT NULL,
  vetting_types text[] DEFAULT '{}'::text[] NOT NULL,
  vetting_fee_acknowledged boolean DEFAULT false NOT NULL,
  metadata jsonb DEFAULT '{}'::jsonb,
  other_needs text,
  schedule jsonb DEFAULT '{}'::jsonb,
  onboarding_complete boolean DEFAULT false NOT NULL,
  availability_days text[] DEFAULT '{}'::text[] NOT NULL,
  availability_blocks text[] DEFAULT '{}'::text[] NOT NULL,
  special_availability text[] DEFAULT '{}'::text[] NOT NULL,
  children_age_groups text[] DEFAULT '{}'::text[] NOT NULL,
  budget_tiers text[] DEFAULT '{}'::text[] NOT NULL,
  transportation_required boolean DEFAULT false NOT NULL,
  language_requirement text DEFAULT 'nice_to_have'::text NOT NULL,
  require_identity_verified boolean DEFAULT false NOT NULL,
  require_background_verified boolean DEFAULT false NOT NULL,
  languages text[] DEFAULT '{}'::text[] NOT NULL,
  availability_detail jsonb DEFAULT '{}'::jsonb NOT NULL,
  roles text[] DEFAULT '{}'::text[],
  avatar_url text,
  comfortable_with_pets boolean DEFAULT false,
  smoke_free_required boolean DEFAULT false,
  willing_to_travel boolean DEFAULT false,
  available_overnight boolean DEFAULT false,
  emergency_contact_name text,
  emergency_contact_phone text,
  emergency_contact_relationship text,
  privacy_show_full_name boolean DEFAULT true,
  privacy_show_location boolean DEFAULT true,
  privacy_show_phone boolean DEFAULT false,
  privacy_appear_in_search boolean DEFAULT true,
  phone_verified boolean DEFAULT false,
  instagram_handle text,
  linkedin_url text,
  facebook_url text,
  care_need_options text[],
  care_offer_options text[],
  care_specific_needs text[],
  current_care_setup text,
  hosting_interest boolean,
  target_budget_range text,
  target_budget text,
  budget_tier text,
  support_offered text[],
  support_needed text[],
  support_notes text,
  weekly_schedule jsonb DEFAULT '{}'::jsonb,
  available_to_help_schedule jsonb DEFAULT '{}'::jsonb,
  notification_prefs jsonb DEFAULT '{}'::jsonb,
  matching_prefs jsonb DEFAULT '{}'::jsonb,
  village_prefs jsonb DEFAULT '{}'::jsonb,
  schedule_notes text,
  timezone text DEFAULT 'PT'::text,
  home_type text,
  has_parking boolean,
  has_stairs boolean,
  budget_min integer,
  budget_max integer,
  can_lift_30lbs boolean,
  comfortable_with_stairs boolean,
  has_transportation boolean,
  needs_caregiver_driver boolean DEFAULT false,
  max_travel_miles integer,
  overnight_available boolean DEFAULT false,
  referral_code text DEFAULT ''::text,
  referral_count integer DEFAULT 0,
  has_yard boolean DEFAULT false,
  has_pool boolean DEFAULT false,
  has_pets boolean DEFAULT false,
  pet_types text,
  pet_notes text,
  home_allergy_notes text,
  home_notes text,
  interests text[] DEFAULT '{}'::text[],
  commute_range text,
  num_floors integer,
  home_allergies text[] DEFAULT '{}'::text[]
);

CREATE TABLE public.messages (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  conversation_id uuid NOT NULL,
  sender_id uuid NOT NULL,
  content text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  read_at timestamp with time zone,
  edited_at timestamp with time zone
);

CREATE TABLE public.notifications (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  user_id uuid NOT NULL,
  type text NOT NULL,
  title text NOT NULL,
  body text,
  post_id uuid,
  comment_id uuid,
  from_user_id uuid,
  care_need_id uuid,
  read boolean DEFAULT false,
  read_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now(),
  link text
);

CREATE TABLE public.post_comments (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  post_id uuid NOT NULL,
  author_id uuid NOT NULL,
  content text NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  parent_comment_id uuid
);

CREATE TABLE public.post_likes (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  post_id uuid NOT NULL,
  user_id uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.post_reports (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  post_id uuid NOT NULL,
  reporter_id uuid NOT NULL,
  reason text NOT NULL,
  created_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.posts (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  author_id uuid NOT NULL,
  type text,
  content text NOT NULL,
  context_type text,
  neighborhood text,
  meta_data jsonb DEFAULT '{}'::jsonb,
  created_at timestamp with time zone DEFAULT now(),
  lat double precision,
  lng double precision,
  zip_code text,
  post_type text DEFAULT 'general'::text
);

CREATE TABLE public.project_fingerprint (
  id boolean DEFAULT true NOT NULL,
  project_ref text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.public_profiles (
  user_id uuid NOT NULL,
  display_name text NOT NULL,
  role text NOT NULL,
  photo_url text,
  city text,
  state text,
  verified boolean DEFAULT false,
  response_rate integer,
  last_active text,
  availability text[],
  kids_ages integer[],
  match_days text[]
);

CREATE TABLE public.saved_matches (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  saver_id uuid NOT NULL,
  saved_member_id uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.user_preferences (
  user_id uuid NOT NULL,
  posts_radius_miles integer DEFAULT 5,
  notification_prefs jsonb DEFAULT '{}'::jsonb,
  theme text DEFAULT 'light'::text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now()
);

CREATE TABLE public.waitlist (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  first_name text NOT NULL,
  last_name text NOT NULL,
  email text NOT NULL,
  zip_code text,
  role text,
  looking_for text,
  why_join text,
  hear_about_us text,
  referred_by text,
  referral_code text,
  status text DEFAULT 'pending'::text,
  linkedin_url text,
  instagram_handle text,
  review_notes text,
  approved_at timestamp with time zone,
  invited_at timestamp with time zone,
  converted_at timestamp with time zone,
  phone text
);


-- ----------------------------------------------------------------------------
-- Comments
-- ----------------------------------------------------------------------------

COMMENT ON COLUMN public.care_needs.also_open_to IS 'Secondary care types user would consider';
COMMENT ON COLUMN public.care_needs.duration_type IS 'ongoing or short-term';
COMMENT ON COLUMN public.care_needs.is_active IS 'Only one care need per user should be active at a time';


-- ----------------------------------------------------------------------------
-- Constraints (94): primary keys, unique, check, foreign keys
-- ----------------------------------------------------------------------------

ALTER TABLE public.care_needs ADD CONSTRAINT care_requests_pkey PRIMARY KEY (id);
ALTER TABLE public.care_needs ADD CONSTRAINT care_requests_status_check CHECK ((status = ANY (ARRAY['open'::text, 'paused'::text, 'filled'::text])));
ALTER TABLE public.care_needs ADD CONSTRAINT care_requests_visibility_check CHECK ((visibility = ANY (ARRAY['village_only'::text, 'local'::text])));
ALTER TABLE public.care_needs ADD CONSTRAINT care_needs_member_id_fkey FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.caregiver_profiles ADD CONSTRAINT caregiver_profiles_pkey PRIMARY KEY (id);
ALTER TABLE public.caregiver_profiles ADD CONSTRAINT unique_caregiver_user_id UNIQUE (user_id);
ALTER TABLE public.caregiver_profiles ADD CONSTRAINT caregiver_profiles_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'inactive'::text, 'suspended'::text])));
ALTER TABLE public.caregiver_profiles ADD CONSTRAINT caregiver_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);
ALTER TABLE public.caregiver_referrals ADD CONSTRAINT caregiver_referrals_pkey PRIMARY KEY (id);
ALTER TABLE public.caregiver_referrals ADD CONSTRAINT caregiver_referrals_caregiver_id_referrer_id_key UNIQUE (caregiver_id, referrer_id);
ALTER TABLE public.caregiver_referrals ADD CONSTRAINT caregiver_referrals_rating_check CHECK (((rating >= 1) AND (rating <= 5)));
ALTER TABLE public.caregiver_referrals ADD CONSTRAINT caregiver_referrals_caregiver_id_fkey FOREIGN KEY (caregiver_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.caregiver_referrals ADD CONSTRAINT caregiver_referrals_referrer_id_fkey FOREIGN KEY (referrer_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.comment_likes ADD CONSTRAINT comment_likes_pkey PRIMARY KEY (id);
ALTER TABLE public.comment_likes ADD CONSTRAINT comment_likes_comment_id_user_id_key UNIQUE (comment_id, user_id);
ALTER TABLE public.comment_likes ADD CONSTRAINT comment_likes_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES post_comments(id) ON DELETE CASCADE;
ALTER TABLE public.comment_likes ADD CONSTRAINT comment_likes_user_id_fkey FOREIGN KEY (user_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.connections ADD CONSTRAINT connections_pkey PRIMARY KEY (id);
ALTER TABLE public.connections ADD CONSTRAINT connections_requester_id_requestee_id_key UNIQUE (requester_id, recipient_id);
ALTER TABLE public.connections ADD CONSTRAINT connections_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.connections ADD CONSTRAINT connections_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.content_reports ADD CONSTRAINT content_reports_pkey PRIMARY KEY (id);
ALTER TABLE public.content_reports ADD CONSTRAINT content_reports_reporter_id_comment_id_key UNIQUE (reporter_id, comment_id);
ALTER TABLE public.content_reports ADD CONSTRAINT content_reports_reporter_id_post_id_key UNIQUE (reporter_id, post_id);
ALTER TABLE public.content_reports ADD CONSTRAINT content_reports_reason_check CHECK ((reason = ANY (ARRAY['spam'::text, 'harassment'::text, 'inappropriate'::text, 'misinformation'::text, 'solicitation'::text, 'other'::text])));
ALTER TABLE public.content_reports ADD CONSTRAINT content_reports_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'reviewed'::text, 'action_taken'::text, 'dismissed'::text])));
ALTER TABLE public.content_reports ADD CONSTRAINT content_reports_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES post_comments(id) ON DELETE CASCADE;
ALTER TABLE public.content_reports ADD CONSTRAINT content_reports_post_id_fkey FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE;
ALTER TABLE public.content_reports ADD CONSTRAINT content_reports_reported_user_id_fkey FOREIGN KEY (reported_user_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.content_reports ADD CONSTRAINT content_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.content_reports ADD CONSTRAINT content_reports_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES members(id);
ALTER TABLE public.conversations ADD CONSTRAINT conversations_pkey PRIMARY KEY (id);
ALTER TABLE public.conversations ADD CONSTRAINT conversations_no_self CHECK ((participant_1 <> participant_2));
ALTER TABLE public.conversations ADD CONSTRAINT conversations_ordered CHECK ((participant_1 < participant_2));
ALTER TABLE public.conversations ADD CONSTRAINT conversations_participant_1_fkey FOREIGN KEY (participant_1) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.conversations ADD CONSTRAINT conversations_participant_2_fkey FOREIGN KEY (participant_2) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.endorsements ADD CONSTRAINT endorsements_pkey PRIMARY KEY (id);
ALTER TABLE public.endorsements ADD CONSTRAINT endorsements_rating_check CHECK (((rating >= 1) AND (rating <= 5)));
ALTER TABLE public.endorsements ADD CONSTRAINT endorsements_author_id_fkey FOREIGN KEY (author_id) REFERENCES members(id);
ALTER TABLE public.endorsements ADD CONSTRAINT endorsements_endorser_id_fkey FOREIGN KEY (endorser_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.endorsements ADD CONSTRAINT endorsements_invite_id_fkey FOREIGN KEY (invite_id) REFERENCES invites(id) ON DELETE SET NULL;
ALTER TABLE public.endorsements ADD CONSTRAINT endorsements_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE public.interest_requests ADD CONSTRAINT interest_requests_pkey PRIMARY KEY (id);
ALTER TABLE public.interest_requests ADD CONSTRAINT interest_unique UNIQUE (request_id, caregiver_id);
ALTER TABLE public.interest_requests ADD CONSTRAINT interest_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'declined'::text])));
ALTER TABLE public.interest_requests ADD CONSTRAINT interest_requests_caregiver_id_fkey FOREIGN KEY (caregiver_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.interest_requests ADD CONSTRAINT interest_requests_request_id_fkey FOREIGN KEY (request_id) REFERENCES care_needs(id) ON DELETE CASCADE;
ALTER TABLE public.invites ADD CONSTRAINT invites_pkey PRIMARY KEY (id);
ALTER TABLE public.invites ADD CONSTRAINT invites_inviter_id_invitee_email_key UNIQUE (inviter_id, invitee_email);
ALTER TABLE public.invites ADD CONSTRAINT invites_inviter_id_fkey FOREIGN KEY (inviter_id) REFERENCES members(id);
ALTER TABLE public.kids ADD CONSTRAINT kids_pkey PRIMARY KEY (id);
ALTER TABLE public.kids ADD CONSTRAINT kids_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.members ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE public.members ADD CONSTRAINT users_email_key UNIQUE (email);
ALTER TABLE public.members ADD CONSTRAINT users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.messages ADD CONSTRAINT messages_pkey PRIMARY KEY (id);
ALTER TABLE public.messages ADD CONSTRAINT messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE;
ALTER TABLE public.messages ADD CONSTRAINT messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check CHECK ((type = ANY (ARRAY['mention'::text, 'like'::text, 'comment'::text, 'reply'::text, 'connection_request'::text, 'connection_accepted'::text, 'care_need'::text, 'match'::text, 'message'::text, 'village_update'::text, 'report_resolved'::text])));
ALTER TABLE public.notifications ADD CONSTRAINT notifications_comment_id_fkey FOREIGN KEY (comment_id) REFERENCES post_comments(id) ON DELETE CASCADE;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_from_user_id_fkey FOREIGN KEY (from_user_id) REFERENCES members(id) ON DELETE SET NULL;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_post_id_fkey FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.post_comments ADD CONSTRAINT post_comments_pkey PRIMARY KEY (id);
ALTER TABLE public.post_comments ADD CONSTRAINT post_comments_author_id_fkey FOREIGN KEY (author_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.post_comments ADD CONSTRAINT post_comments_parent_comment_id_fkey FOREIGN KEY (parent_comment_id) REFERENCES post_comments(id) ON DELETE CASCADE;
ALTER TABLE public.post_comments ADD CONSTRAINT post_comments_post_id_fkey FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE;
ALTER TABLE public.post_likes ADD CONSTRAINT post_likes_pkey PRIMARY KEY (id);
ALTER TABLE public.post_likes ADD CONSTRAINT post_likes_post_id_user_id_key UNIQUE (post_id, user_id);
ALTER TABLE public.post_likes ADD CONSTRAINT post_likes_post_id_fkey FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE;
ALTER TABLE public.post_likes ADD CONSTRAINT post_likes_user_id_fkey FOREIGN KEY (user_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.post_reports ADD CONSTRAINT post_reports_pkey PRIMARY KEY (id);
ALTER TABLE public.post_reports ADD CONSTRAINT post_reports_post_id_fkey FOREIGN KEY (post_id) REFERENCES posts(id);
ALTER TABLE public.post_reports ADD CONSTRAINT post_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES members(id);
ALTER TABLE public.posts ADD CONSTRAINT posts_pkey PRIMARY KEY (id);
ALTER TABLE public.posts ADD CONSTRAINT posts_context_type_check CHECK ((context_type = ANY (ARRAY['family'::text, 'caregiver'::text, 'community'::text])));
ALTER TABLE public.posts ADD CONSTRAINT posts_type_check CHECK ((type = ANY (ARRAY['question'::text, 'availability'::text, 'win'::text, 'share'::text, 'community'::text])));
ALTER TABLE public.posts ADD CONSTRAINT posts_author_id_fkey FOREIGN KEY (author_id) REFERENCES members(id);
ALTER TABLE public.project_fingerprint ADD CONSTRAINT project_fingerprint_pkey PRIMARY KEY (id);
ALTER TABLE public.project_fingerprint ADD CONSTRAINT only_one_row CHECK ((id = true));
ALTER TABLE public.public_profiles ADD CONSTRAINT public_profiles_pkey PRIMARY KEY (user_id);
ALTER TABLE public.public_profiles ADD CONSTRAINT public_profiles_role_check CHECK ((role = ANY (ARRAY['parent'::text, 'caregiver'::text, 'hybrid'::text])));
ALTER TABLE public.public_profiles ADD CONSTRAINT public_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.saved_matches ADD CONSTRAINT saved_matches_pkey PRIMARY KEY (id);
ALTER TABLE public.saved_matches ADD CONSTRAINT saved_matches_no_self CHECK ((saver_id <> saved_member_id));
ALTER TABLE public.saved_matches ADD CONSTRAINT saved_matches_saved_member_id_fkey FOREIGN KEY (saved_member_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.saved_matches ADD CONSTRAINT saved_matches_saver_id_fkey FOREIGN KEY (saver_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.user_preferences ADD CONSTRAINT user_preferences_pkey PRIMARY KEY (user_id);
ALTER TABLE public.user_preferences ADD CONSTRAINT user_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES members(id) ON DELETE CASCADE;
ALTER TABLE public.waitlist ADD CONSTRAINT waitlist_pkey PRIMARY KEY (id);
ALTER TABLE public.waitlist ADD CONSTRAINT waitlist_email_key UNIQUE (email);
ALTER TABLE public.waitlist ADD CONSTRAINT waitlist_referral_code_key UNIQUE (referral_code);
ALTER TABLE public.waitlist ADD CONSTRAINT waitlist_role_check CHECK ((role = ANY (ARRAY['family'::text, 'caregiver'::text, 'both'::text])));


-- ----------------------------------------------------------------------------
-- Indexes (38, excluding indexes backing constraints)
-- ----------------------------------------------------------------------------

CREATE UNIQUE INDEX conversations_pair_unique ON public.conversations USING btree (participant_1, participant_2);
CREATE INDEX idx_care_needs_care_type ON public.care_needs USING btree (care_type);
CREATE INDEX idx_care_needs_member_active ON public.care_needs USING btree (member_id, is_active) WHERE (is_active = true);
CREATE INDEX idx_care_requests_open_vis ON public.care_needs USING btree (visibility) WHERE (status = 'open'::text);
CREATE INDEX idx_caregiver_availability_blocks ON public.caregiver_profiles USING gin (availability_blocks);
CREATE INDEX idx_caregiver_availability_days ON public.caregiver_profiles USING gin (availability_days);
CREATE INDEX idx_caregiver_languages ON public.caregiver_profiles USING gin (languages);
CREATE INDEX idx_caregiver_rate_tiers ON public.caregiver_profiles USING gin (rate_tiers);
CREATE INDEX idx_connections_recipient ON public.connections USING btree (recipient_id);
CREATE INDEX idx_connections_ree_status ON public.connections USING btree (recipient_id, status);
CREATE INDEX idx_connections_req_status ON public.connections USING btree (requester_id, status);
CREATE INDEX idx_connections_requester ON public.connections USING btree (requester_id);
CREATE INDEX idx_connections_status ON public.connections USING btree (status);
CREATE INDEX idx_endorsements_recipient ON public.endorsements USING btree (recipient_id) WHERE (is_visible = true);
CREATE UNIQUE INDEX idx_endorsements_unique ON public.endorsements USING btree (endorser_id, recipient_email);
CREATE INDEX idx_interest_requests_caregiver_request ON public.interest_requests USING btree (caregiver_id, request_id);
CREATE INDEX idx_members_availability_blocks ON public.members USING gin (availability_blocks);
CREATE INDEX idx_members_availability_days ON public.members USING gin (availability_days);
CREATE INDEX idx_members_budget_tiers ON public.members USING gin (budget_tiers);
CREATE INDEX idx_members_care_types ON public.members USING gin (care_types);
CREATE INDEX idx_members_children_age_groups ON public.members USING gin (children_age_groups);
CREATE INDEX idx_members_languages ON public.members USING gin (languages);
CREATE INDEX idx_notifications_created ON public.notifications USING btree (created_at DESC);
CREATE INDEX idx_notifications_unread ON public.notifications USING btree (user_id, read) WHERE (read = false);
CREATE INDEX idx_notifications_user ON public.notifications USING btree (user_id);
CREATE INDEX idx_post_comments_parent ON public.post_comments USING btree (parent_comment_id);
CREATE INDEX idx_posts_created ON public.posts USING btree (created_at DESC);
CREATE INDEX idx_posts_created_at ON public.posts USING btree (created_at DESC);
CREATE INDEX idx_posts_location ON public.posts USING btree (lat, lng);
CREATE INDEX idx_posts_neighborhood ON public.posts USING btree (neighborhood);
CREATE INDEX idx_posts_type ON public.posts USING btree (post_type);
CREATE INDEX idx_posts_zip ON public.posts USING btree (zip_code);
CREATE INDEX idx_referrals_caregiver ON public.caregiver_referrals USING btree (caregiver_id);
CREATE INDEX idx_referrals_referrer ON public.caregiver_referrals USING btree (referrer_id);
CREATE INDEX idx_reports_created ON public.content_reports USING btree (created_at DESC);
CREATE INDEX idx_reports_status ON public.content_reports USING btree (status);
CREATE INDEX messages_conversation_idx ON public.messages USING btree (conversation_id, created_at);
CREATE UNIQUE INDEX saved_matches_unique ON public.saved_matches USING btree (saver_id, saved_member_id);


-- ----------------------------------------------------------------------------
-- Views (5)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE VIEW public.match_people AS
 SELECT m.id,
    m.first_name,
    m.last_name,
    m.role,
    m.neighborhood,
    m.bio,
    m.kids_ages,
    m.languages,
    m.availability_days,
    m.availability_blocks,
    cp.avatar_url,
    cp.years_experience,
    cp.availability_type,
    cp.background_check_status,
    cp.verified_at
   FROM members m
     LEFT JOIN caregiver_profiles cp ON cp.user_id = m.id;

CREATE OR REPLACE VIEW public.members_connected AS
 SELECT id,
    email,
    first_name,
    last_name,
    phone,
    zip_code,
    address,
    role,
    num_kids,
    kids_ages,
    care_types,
    schedule_preferences,
    bio,
    profile_complete,
    waitlist_entry_id,
    created_at,
    updated_at,
    also_open_to,
    situation,
    timeline,
    neighborhood,
    schedule_flexible,
    caregiver_work_types,
    ready_to_start,
    user_intent,
    vetting_required,
    vetting_status,
    vetting_types,
    vetting_fee_acknowledged,
    metadata,
    other_needs,
    schedule,
    onboarding_complete,
    availability_days,
    availability_blocks,
    special_availability,
    children_age_groups,
    budget_tiers,
    transportation_required,
    language_requirement,
    require_identity_verified,
    require_background_verified,
    languages,
    availability_detail,
    roles,
    avatar_url,
    comfortable_with_pets,
    smoke_free_required,
    willing_to_travel,
    available_overnight,
    emergency_contact_name,
    emergency_contact_phone,
    emergency_contact_relationship,
    privacy_show_full_name,
    privacy_show_location,
    privacy_show_phone,
    privacy_appear_in_search,
    phone_verified,
    instagram_handle,
    linkedin_url,
    facebook_url,
    care_need_options,
    care_offer_options,
    care_specific_needs,
    current_care_setup,
    hosting_interest,
    target_budget_range,
    target_budget,
    budget_tier,
    support_offered,
    support_needed,
    support_notes,
    weekly_schedule,
    available_to_help_schedule,
    notification_prefs,
    matching_prefs,
    village_prefs,
    schedule_notes,
    timezone
   FROM members m
  WHERE id = auth.uid() OR (EXISTS ( SELECT 1
           FROM connections c
          WHERE c.status = 'accepted'::text AND (c.requester_id = auth.uid() AND c.recipient_id = m.id OR c.requester_id = m.id AND c.recipient_id = auth.uid())));

CREATE OR REPLACE VIEW public.members_preview AS
 SELECT id,
    first_name,
    role,
    neighborhood,
    zip_code,
    bio,
    num_kids,
    children_age_groups,
    care_types,
    availability_days,
    availability_blocks,
    schedule_flexible,
    languages,
    situation,
    timeline,
    also_open_to,
    budget_tiers
   FROM members;

CREATE OR REPLACE VIEW public.posts_with_author AS
 SELECT p.id,
    p.author_id,
    p.type,
    p.content,
    p.context_type,
    p.neighborhood,
    p.created_at,
    jsonb_build_object('first_name', m.first_name, 'role', m.role, 'neighborhood', m.neighborhood) AS author
   FROM posts p
     JOIN members_preview m ON m.id = p.author_id;

CREATE OR REPLACE VIEW public.public_profiles_v0 AS
 SELECT m.id,
    m.first_name,
    m.last_name,
    m.role,
    m.neighborhood,
    m.bio,
    m.num_kids,
    m.kids_ages,
    m.languages,
    m.availability_days,
    m.availability_blocks,
    cp.avatar_url,
    cp.years_experience,
    cp.availability_type,
    cp.background_check_status,
    cp.verified_at
   FROM members m
     LEFT JOIN caregiver_profiles cp ON cp.user_id = m.id;


-- ----------------------------------------------------------------------------
-- Functions (21)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.get_caregiver_opportunities_v0(limit_count integer DEFAULT 30)
 RETURNS TABLE(request_id uuid, family_id uuid, area_bucket text, care_type text, days_needed text[], time_windows text[], age_bands text[], start_timeframe text, pay_band text, requirements text[], notes_for_caregiver text, visibility text, status text, created_at timestamp with time zone, family_first_name text, family_neighborhood text, family_num_kids integer, family_kids_ages integer[])
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  select
    cr.id as request_id,
    cr.member_id as family_id,
    cr.area_bucket,
    cr.care_type,
    cr.days_needed,
    cr.time_windows,
    cr.age_bands,
    cr.start_timeframe,
    cr.pay_band,
    cr.requirements,
    cr.notes_for_caregiver,
    cr.visibility,
    cr.status,
    cr.created_at,
    m.first_name as family_first_name,
    m.neighborhood as family_neighborhood,
    m.num_kids as family_num_kids,
    m.kids_ages as family_kids_ages
  from public.care_requests cr
  join public.members m on m.id = cr.member_id
  where cr.status = 'open'
    and cr.visibility in ('public','caregivers')
  order by cr.created_at desc
  limit limit_count;
$function$;

CREATE OR REPLACE FUNCTION public.get_community_intel(query_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    user_geo RECORD;
    cohort_count INT;
    cohort_type TEXT;
    top_needs JSONB;
BEGIN
    -- Security: lock to self
    IF auth.uid() IS NULL OR query_user_id <> auth.uid() THEN
        RAISE EXCEPTION 'Unauthorized access to community intel';
    END IF;

    -- Get user location
    SELECT neighborhood, zip_code
    INTO user_geo
    FROM members
    WHERE id = query_user_id;

    -- Determine cohort
    IF user_geo.neighborhood IS NOT NULL AND length(trim(user_geo.neighborhood)) > 0 THEN
        cohort_type := 'neighborhood';
        SELECT count(*) INTO cohort_count
        FROM members
        WHERE role = 'family'
          AND id <> query_user_id
          AND lower(neighborhood) = lower(user_geo.neighborhood);

    ELSIF user_geo.zip_code IS NOT NULL AND length(trim(user_geo.zip_code)) > 0 THEN
        cohort_type := 'zip';
        SELECT count(*) INTO cohort_count
        FROM members
        WHERE role = 'family'
          AND id <> query_user_id
          AND zip_code = user_geo.zip_code;

    ELSE
        RETURN jsonb_build_object(
            'status', 'unavailable',
            'reason', 'no_location'
        );
    END IF;

    -- Privacy threshold
    IF cohort_count < 5 THEN
        RETURN jsonb_build_object(
            'status', 'seed',
            'cohort_size', cohort_count,
            'cohort_type', cohort_type,
            'message', 'Not enough local data yet. Showing benchmarks.'
        );
    END IF;

    -- Aggregate top needs
    SELECT COALESCE(jsonb_agg(need ORDER BY freq DESC), '[]'::jsonb)
    INTO top_needs
    FROM (
        SELECT need, count(*) AS freq
        FROM (
            SELECT unnest(care_need_options) AS need
            FROM members
            WHERE role = 'family'
              AND id <> query_user_id
              AND (
                (cohort_type = 'neighborhood' AND lower(neighborhood) = lower(user_geo.neighborhood))
                OR
                (cohort_type = 'zip' AND zip_code = user_geo.zip_code)
              )
        ) t
        GROUP BY need
        ORDER BY freq DESC
        LIMIT 3
    ) ranked;

    RETURN jsonb_build_object(
        'status', 'active',
        'cohort_size', cohort_count,
        'cohort_type', cohort_type,
        'top_needs', top_needs
    );
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_connected_member_profile(member_id uuid)
 RETURNS TABLE(id uuid, first_name text, last_name text, role text, bio text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  -- must be authed
  if auth.uid() is null then
    raise exception 'Unauthorized';
  end if;

  -- allow self
  if member_id = auth.uid() then
    return query
    select m.id, m.first_name, m.last_name, m.role::text, m.bio
    from public.members m
    where m.id = member_id;
    return;
  end if;

  -- require accepted connection in either direction
  if not exists (
    select 1
    from public.connections c
    where c.status = 'accepted'
      and (
        (c.requester_id = auth.uid() and c.requestee_id = member_id)
        or
        (c.requestee_id = auth.uid() and c.requester_id = member_id)
      )
  ) then
    raise exception 'Not connected';
  end if;

  return query
  select m.id, m.first_name, m.last_name, m.role::text, m.bio
  from public.members m
  where m.id = member_id;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_connection_count(user_id uuid)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  SELECT COUNT(*)::INTEGER
  FROM connections
  WHERE (requester_id = user_id OR recipient_id = user_id)
    AND status = 'accepted';
$function$;

CREATE OR REPLACE FUNCTION public.get_connection_status(user_a uuid, user_b uuid)
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  SELECT COALESCE(
    (SELECT status FROM connections 
     WHERE (requester_id = user_a AND recipient_id = user_b)
        OR (requester_id = user_b AND recipient_id = user_a)
     LIMIT 1),
    'none'
  );
$function$;

CREATE OR REPLACE FUNCTION public.get_discoverable_members()
 RETURNS TABLE(id uuid, first_name text, last_name text, role text, neighborhood text, bio text, num_kids integer, kids_ages integer[], languages text[], availability_days text[], availability_blocks text[])
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  with me as (
    select neighborhood
    from public.members
    where id = auth.uid()
    limit 1
  )
  select
    m.id,
    m.first_name,
    m.last_name,
    m.role,
    m.neighborhood,
    m.bio,
    m.num_kids,
    m.kids_ages,
    m.languages,
    m.availability_days,
    m.availability_blocks
  from public.members m
  cross join me
  where m.id <> auth.uid()
    and (
      me.neighborhood is null
      or (m.neighborhood is not null and m.neighborhood = me.neighborhood)
    );
$function$;

CREATE OR REPLACE FUNCTION public.get_family_matches_v0(limit_count integer DEFAULT 30)
 RETURNS TABLE(id uuid, first_name text, last_name text, role text, neighborhood text, bio text, num_kids integer, kids_ages integer[], languages text[], availability_days text[], availability_blocks text[], avatar_url text, years_experience text, availability_type text, background_check_status text, verified_at timestamp with time zone)
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  select
    p.id,
    p.first_name,
    p.last_name,
    p.role,
    p.neighborhood,
    p.bio,
    p.num_kids,
    p.kids_ages,
    p.languages,
    p.availability_days,
    p.availability_blocks,
    p.avatar_url,
    p.years_experience,
    p.availability_type,
    p.background_check_status,
    p.verified_at
  from public.public_profiles_v0 p
  where p.id <> auth.uid()
    and p.role in ('family','caregiver')
  limit limit_count;
$function$;

CREATE OR REPLACE FUNCTION public.get_incoming_interests()
 RETURNS TABLE(interest_id uuid, care_type text, expressed_at timestamp with time zone, interest_status text, area_bucket text, request_visibility text, caregiver_first_name text, caregiver_last_name text, caregiver_type text, years_experience text, certifications jsonb)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Unauthorized';
  end if;

  return query
  select
    ir.id as interest_id,
    cr.care_type,
    ir.created_at as expressed_at,
    ir.status as interest_status,
    cr.area_bucket,
    cr.visibility as request_visibility,
    m.first_name as caregiver_first_name,
    m.last_name as caregiver_last_name,
    cp.role_type as caregiver_type,
    cp.years_experience::text,
    cp.certifications
  from public.interest_requests ir
  join public.care_requests cr on cr.id = ir.request_id
  join public.members m on m.id = ir.caregiver_id
  left join public.caregiver_profiles cp on cp.user_id = ir.caregiver_id
  where cr.member_id = auth.uid()
  order by ir.created_at desc;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_mutual_connections(user_a uuid, user_b uuid)
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
AS $function$
  SELECT COUNT(*)::INTEGER FROM (
    SELECT CASE 
      WHEN requester_id = user_a THEN recipient_id 
      ELSE requester_id 
    END AS connected_to
    FROM connections
    WHERE (requester_id = user_a OR recipient_id = user_a)
      AND status = 'accepted'
    INTERSECT
    SELECT CASE 
      WHEN requester_id = user_b THEN recipient_id 
      ELSE requester_id 
    END AS connected_to
    FROM connections
    WHERE (requester_id = user_b OR recipient_id = user_b)
      AND status = 'accepted'
  ) AS mutual;
$function$;

CREATE OR REPLACE FUNCTION public.get_opportunity_cards()
 RETURNS TABLE(request_id uuid, area_bucket text, care_type text, days_needed text[], time_windows text[], age_bands text[], start_timeframe text, pay_band text, requirements text[], notes_for_caregiver text, visibility text, mutual_connections_count integer, already_expressed_interest boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Unauthorized';
  end if;

  -- caregiver gate
  if not exists (
    select 1
    from public.members m
    where m.id = auth.uid()
      and ('caregiver' = any(coalesce(m.roles, '{}'::text[])))
  ) then
    raise exception 'Forbidden';
  end if;

  return query
  with my_connections as (
    select
      case
        when c.requester_id = auth.uid() then c.requestee_id
        else c.requester_id
      end as connected_id
    from public.connections c
    where (c.requester_id = auth.uid() or c.requestee_id = auth.uid())
      and c.status = 'accepted'
  ),
  family_connections as (
    select
      cr.member_id as family_id,
      case
        when c.requester_id = cr.member_id then c.requestee_id
        else c.requester_id
      end as connected_id
    from public.care_requests cr
    join public.connections c
      on (c.requester_id = cr.member_id or c.requestee_id = cr.member_id)
    where c.status = 'accepted'
  )
  select
    cr.id,
    cr.area_bucket,
    cr.care_type,
    cr.days_needed,
    cr.time_windows,
    cr.age_bands,
    cr.start_timeframe,
    cr.pay_band,
    cr.requirements,
    cr.notes_for_caregiver,
    cr.visibility,

    coalesce((
      select count(*)::int
      from (
        select connected_id from my_connections
        intersect
        select connected_id from family_connections fc
        where fc.family_id = cr.member_id
      ) x
    ), 0) as mutual_connections_count,

    exists (
      select 1
      from public.interest_requests ir
      where ir.request_id = cr.id
        and ir.caregiver_id = auth.uid()
    ) as already_expressed_interest

  from public.care_requests cr
  where cr.status = 'open'
    and (
      -- Village-only: caregiver must be directly connected to the family
      (cr.visibility = 'village_only' and exists (
        select 1
        from public.connections c
        where c.status = 'accepted'
          and (
            (c.requester_id = auth.uid() and c.requestee_id = cr.member_id)
            or
            (c.requestee_id = auth.uid() and c.requester_id = cr.member_id)
          )
      ))

      -- Local: implemented for future; you can hide in UI for v1
      or (cr.visibility = 'local' and exists (
        select 1
        from public.members m
        where m.id = auth.uid()
          and ('caregiver' = any(coalesce(m.roles, '{}'::text[])))
          and left(coalesce(m.zip_code,''), 3) = cr.area_bucket
          and m.vetting_status in ('approved','verified')
      ))
    );
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_or_create_conversation(other_member_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  my_id uuid := auth.uid();
  p1 uuid;
  p2 uuid;
  conv_id uuid;
BEGIN
  IF my_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;
  
  IF other_member_id = my_id THEN
    RAISE EXCEPTION 'Cannot message yourself';
  END IF;
  
  -- Order participants consistently (smaller UUID first)
  IF my_id < other_member_id THEN
    p1 := my_id;
    p2 := other_member_id;
  ELSE
    p1 := other_member_id;
    p2 := my_id;
  END IF;
  
  -- Try to find existing conversation
  SELECT id INTO conv_id
  FROM conversations
  WHERE participant_1 = p1 AND participant_2 = p2;
  
  -- Create if not exists
  IF conv_id IS NULL THEN
    INSERT INTO conversations (participant_1, participant_2)
    VALUES (p1, p2)
    RETURNING id INTO conv_id;
  END IF;
  
  RETURN conv_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_referred_caregivers(p_user_id uuid, p_limit integer DEFAULT 10)
 RETURNS TABLE(caregiver_id uuid, display_name text, avatar_url text, experience text, rating numeric, review_count bigint, referrer_name text, referrer_note text, referrer_count bigint, distance_miles double precision, availability_days text[], verified boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
    RETURN QUERY
    WITH my_village AS (
        SELECT recipient_id AS member_id FROM connections 
        WHERE requester_id = p_user_id AND status = 'accepted'
        UNION
        SELECT requester_id AS member_id FROM connections 
        WHERE recipient_id = p_user_id AND status = 'accepted'
        UNION
        SELECT p_user_id
    ),
    relevant_referrals AS (
        SELECT 
            r.caregiver_id,
            r.referrer_id,
            r.rating,
            r.note,
            r.created_at
        FROM caregiver_referrals r
        JOIN my_village v ON r.referrer_id = v.member_id
    ),
    caregiver_stats AS (
        SELECT 
            rr.caregiver_id,
            COUNT(DISTINCT rr.referrer_id) AS ref_count,
            AVG(rr.rating)::numeric(3,1) AS avg_rating
        FROM relevant_referrals rr
        GROUP BY rr.caregiver_id
    ),
    primary_referrer AS (
        SELECT DISTINCT ON (rr.caregiver_id)
            rr.caregiver_id,
            m.first_name || ' ' || LEFT(m.last_name, 1) || '.' AS ref_name,
            rr.note AS ref_note
        FROM relevant_referrals rr
        JOIN members m ON rr.referrer_id = m.id
        ORDER BY rr.caregiver_id, rr.created_at DESC
    )
    SELECT 
        m.id AS caregiver_id,
        (m.first_name || ' ' || LEFT(m.last_name, 1) || '.')::TEXT AS display_name,
        m.avatar_url::TEXT,
        COALESCE(m.bio, 'Experienced caregiver')::TEXT AS experience,
        COALESCE(cs.avg_rating, 0)::NUMERIC AS rating,
        COALESCE(cs.ref_count, 0)::BIGINT AS review_count,
        COALESCE(pr.ref_name, 'A village member')::TEXT AS referrer_name,
        pr.ref_note::TEXT AS referrer_note,
        COALESCE(cs.ref_count, 0)::BIGINT AS referrer_count,
        0.0::FLOAT AS distance_miles,
        m.availability_days::TEXT[] AS availability_days,
        (m.vetting_status = 'verified' OR m.vetting_status = 'approved')::BOOLEAN AS verified
    FROM members m
    JOIN caregiver_stats cs ON cs.caregiver_id = m.id
    LEFT JOIN primary_referrer pr ON pr.caregiver_id = m.id
    ORDER BY cs.avg_rating DESC NULLS LAST, cs.ref_count DESC
    LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_referred_caretakers(p_viewer_id uuid, p_limit integer DEFAULT 3)
 RETURNS TABLE(member_id uuid, display_name text, role text, avatar_url text, neighborhood text, care_types text[], availability_days text[], endorsement_count bigint, avg_rating numeric, endorsed_by_name text, endorsed_by_relationship text[])
 LANGUAGE sql
 STABLE
AS $function$
  SELECT DISTINCT ON (m.id)
    m.id AS member_id,
    m.first_name || ' ' || LEFT(COALESCE(m.last_name, ''), 1) || '.' AS display_name,
    m.role,
    m.avatar_url,
    m.neighborhood,
    m.care_types,
    m.availability_days,
    (SELECT COUNT(*) FROM endorsements e2 WHERE e2.recipient_id = m.id AND e2.is_visible = true) AS endorsement_count,
    (SELECT ROUND(AVG(e2.rating)::numeric, 1) FROM endorsements e2 WHERE e2.recipient_id = m.id AND e2.is_visible = true AND e2.rating IS NOT NULL) AS avg_rating,
    endorser.first_name AS endorsed_by_name,
    e.relationship AS endorsed_by_relationship
  FROM endorsements e
  JOIN connections c ON (
    (c.requester_id = p_viewer_id AND c.recipient_id = e.author_id AND c.status = 'accepted')
    OR
    (c.recipient_id = p_viewer_id AND c.requester_id = e.author_id AND c.status = 'accepted')
  )
  JOIN members m ON m.id = e.recipient_id AND m.role IN ('caregiver', 'both')
  JOIN members endorser ON endorser.id = e.author_id
  WHERE e.is_visible = true
    AND m.id != p_viewer_id
    AND m.onboarding_complete = true
  ORDER BY m.id, e.created_at DESC
  LIMIT p_limit;
$function$;

CREATE OR REPLACE FUNCTION public.get_suggested_connections(p_user_id uuid, p_limit integer DEFAULT 10)
 RETURNS TABLE(member_id uuid, display_name text, avatar_url text, neighborhood text, zip_code text, role text, mutual_connection_count bigint)
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
  RETURN QUERY
  SELECT 
    m.id as member_id,
    m.first_name || ' ' || LEFT(m.last_name, 1) || '.' as display_name,
    m.avatar_url,
    m.neighborhood,
    m.zip_code,
    m.role,
    (
      SELECT COUNT(*)
      FROM connections c1
      JOIN connections c2 ON (
        (c1.requester_id = c2.requester_id OR c1.requester_id = c2.recipient_id OR
         c1.recipient_id = c2.requester_id OR c1.recipient_id = c2.recipient_id)
      )
      WHERE c1.status = 'accepted'
        AND c2.status = 'accepted'
        AND (c1.requester_id = p_user_id OR c1.recipient_id = p_user_id)
        AND (c2.requester_id = m.id OR c2.recipient_id = m.id)
        AND NOT (c1.requester_id = m.id OR c1.recipient_id = m.id)
    )::bigint as mutual_connection_count
  FROM members m
  WHERE 
    m.id != p_user_id
    AND NOT EXISTS (
      SELECT 1 FROM connections c
      WHERE c.status IN ('accepted', 'pending')
      AND (
        (c.requester_id = p_user_id AND c.recipient_id = m.id)
        OR (c.recipient_id = p_user_id AND c.requester_id = m.id)
      )
    )
    AND m.onboarding_complete = true
    AND m.privacy_appear_in_search = true
  ORDER BY mutual_connection_count DESC, m.created_at DESC
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_top_matches(p_user_id uuid, p_match_filter text DEFAULT 'all'::text, p_limit integer DEFAULT 10)
 RETURNS TABLE(member_id uuid, display_name text, role text, avatar_url text, match_score integer, distance_miles numeric, availability_days text[], care_types text[])
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE
  v_active_care_need record;
  v_user_zip text;
BEGIN
  -- Get user's active care need (use table alias to avoid ambiguity)
  SELECT cn.* INTO v_active_care_need
  FROM care_needs cn
  WHERE cn.member_id = p_user_id AND cn.is_active = true
  LIMIT 1;
  
  -- Get user's location (use table alias)
  SELECT mem.zip_code INTO v_user_zip
  FROM members mem
  WHERE mem.id = p_user_id;

  -- Return matches (use table alias)
  RETURN QUERY
  SELECT 
    m.id as member_id,
    m.first_name || ' ' || LEFT(m.last_name, 1) || '.' as display_name,
    m.role,
    m.avatar_url,
    -- Calculate match score
    (
      CASE WHEN v_active_care_need IS NULL THEN 0 ELSE
        CASE WHEN m.care_types && ARRAY[v_active_care_need.care_type] THEN 50 ELSE 0 END +
        CASE WHEN m.care_types && v_active_care_need.also_open_to THEN 25 ELSE 0 END +
        CASE WHEN m.availability_days && v_active_care_need.days_needed THEN 25 ELSE 0 END
      END
    )::integer as match_score,
    0::numeric as distance_miles,  -- Placeholder for future geo calculation
    m.availability_days,
    m.care_types
  FROM members m
  WHERE 
    m.id != p_user_id
    AND m.onboarding_complete = true
    AND m.privacy_appear_in_search = true
    -- Filter by user type
    AND (
      p_match_filter = 'all'
      OR (p_match_filter = 'caregivers' AND 'caregiver' = ANY(m.roles))
      OR (p_match_filter = 'families' AND 'family' = ANY(m.roles))
    )
    -- Must have some schedule overlap (only if active care need exists)
    AND (v_active_care_need IS NULL OR m.availability_days && v_active_care_need.days_needed)
  ORDER BY match_score DESC
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_waitlist_count()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT count(*)::integer FROM waitlist;
$function$;

CREATE OR REPLACE FUNCTION public.link_endorsements_on_signup()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
BEGIN
    UPDATE endorsements 
    SET recipient_id = NEW.id, updated_at = now()
    WHERE recipient_email = NEW.email 
    AND recipient_id IS NULL;
    RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.set_interest_status(p_interest_id uuid, p_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Unauthorized';
  end if;

  if p_status not in ('accepted','declined') then
    raise exception 'Invalid status';
  end if;

  update public.interest_requests ir
  set status = p_status
  from public.care_requests cr
  where ir.id = p_interest_id
    and cr.id = ir.request_id
    and cr.member_id = auth.uid();
end;
$function$;

CREATE OR REPLACE FUNCTION public.set_updated_at()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.update_incoming_interest_status(p_interest_id uuid, p_new_status text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
begin
  if auth.uid() is null then
    raise exception 'Unauthorized';
  end if;

  -- enforce allowed statuses
  if p_new_status not in ('pending', 'accepted', 'declined') then
    raise exception 'Invalid status: %', p_new_status;
  end if;

  -- only allow transition from pending -> accepted/declined (or keep pending)
  update public.interest_requests ir
  set status = p_new_status,
      updated_at = now()
  where ir.id = p_interest_id
    and ir.status = 'pending'
    and exists (
      select 1
      from public.care_requests cr
      where cr.id = ir.request_id
        and cr.member_id = auth.uid()  -- parent owns the request
    );

  if not found then
    raise exception 'Not found or not allowed';
  end if;
end;
$function$;

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$function$;


-- ----------------------------------------------------------------------------
-- Triggers (2)
-- ----------------------------------------------------------------------------

CREATE TRIGGER care_needs_updated_at BEFORE UPDATE ON public.care_needs FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();
CREATE TRIGGER trigger_link_endorsements AFTER INSERT ON public.members FOR EACH ROW EXECUTE FUNCTION link_endorsements_on_signup();


-- ----------------------------------------------------------------------------
-- Row Level Security
-- ----------------------------------------------------------------------------

ALTER TABLE public.care_needs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.caregiver_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.caregiver_referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comment_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.content_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.endorsements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.interest_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kids ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
-- public.project_fingerprint: RLS is DISABLED in the live project (left as-is).
ALTER TABLE public.public_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_matches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waitlist ENABLE ROW LEVEL SECURITY;


-- ----------------------------------------------------------------------------
-- RLS policies (85)
-- ----------------------------------------------------------------------------


-- care_needs
CREATE POLICY "Connected users can view care needs" ON public.care_needs FOR SELECT TO public USING ((EXISTS ( SELECT 1
   FROM connections
  WHERE ((connections.status = 'accepted'::text) AND (((connections.requester_id = auth.uid()) AND (connections.recipient_id = care_needs.member_id)) OR ((connections.recipient_id = auth.uid()) AND (connections.requester_id = care_needs.member_id)))))));
CREATE POLICY "Families manage own requests" ON public.care_needs FOR ALL TO authenticated USING ((auth.uid() = member_id)) WITH CHECK ((auth.uid() = member_id));
CREATE POLICY "Users can create own care needs" ON public.care_needs FOR INSERT TO public WITH CHECK ((auth.uid() = member_id));
CREATE POLICY "Users can delete own care needs" ON public.care_needs FOR DELETE TO public USING ((auth.uid() = member_id));
CREATE POLICY "Users can read own care needs" ON public.care_needs FOR SELECT TO public USING ((auth.uid() = member_id));
CREATE POLICY "Users can update own care needs" ON public.care_needs FOR UPDATE TO public USING ((auth.uid() = member_id));
CREATE POLICY "care_requests_owner_all" ON public.care_needs FOR ALL TO authenticated USING ((auth.uid() = member_id)) WITH CHECK ((auth.uid() = member_id));
CREATE POLICY "care_requests_read_visible_open" ON public.care_needs FOR SELECT TO authenticated USING (((status = 'open'::text) AND (visibility = ANY (ARRAY['public'::text, 'caregivers'::text]))));

-- caregiver_profiles
CREATE POLICY "Admins can view all profiles" ON public.caregiver_profiles FOR ALL TO service_role USING (true);
CREATE POLICY "caregiver_profiles_insert_own" ON public.caregiver_profiles FOR INSERT TO authenticated WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "caregiver_profiles_select_own" ON public.caregiver_profiles FOR SELECT TO authenticated USING ((auth.uid() = user_id));
CREATE POLICY "caregiver_profiles_update_own" ON public.caregiver_profiles FOR UPDATE TO authenticated USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));

-- caregiver_referrals
CREATE POLICY "Users can create referrals" ON public.caregiver_referrals FOR INSERT TO public WITH CHECK ((referrer_id = auth.uid()));
CREATE POLICY "Users can delete own referrals" ON public.caregiver_referrals FOR DELETE TO public USING ((referrer_id = auth.uid()));
CREATE POLICY "Users can update own referrals" ON public.caregiver_referrals FOR UPDATE TO public USING ((referrer_id = auth.uid()));
CREATE POLICY "Users can view village referrals" ON public.caregiver_referrals FOR SELECT TO public USING (((referrer_id = auth.uid()) OR (referrer_id IN ( SELECT
        CASE
            WHEN (connections.requester_id = auth.uid()) THEN connections.recipient_id
            ELSE connections.requester_id
        END AS requester_id
   FROM connections
  WHERE (((connections.requester_id = auth.uid()) OR (connections.recipient_id = auth.uid())) AND (connections.status = 'accepted'::text))))));

-- comment_likes
CREATE POLICY "Users can like comments" ON public.comment_likes FOR INSERT TO public WITH CHECK ((user_id = auth.uid()));
CREATE POLICY "Users can unlike comments" ON public.comment_likes FOR DELETE TO public USING ((user_id = auth.uid()));
CREATE POLICY "Users can view comment likes" ON public.comment_likes FOR SELECT TO public USING (true);

-- connections
CREATE POLICY "Recipients can update connection status" ON public.connections FOR UPDATE TO public USING ((auth.uid() = recipient_id));
CREATE POLICY "Users can cancel own requests" ON public.connections FOR DELETE TO public USING (((auth.uid() = requester_id) AND (status = 'pending'::text)));
CREATE POLICY "Users can create connections" ON public.connections FOR INSERT TO authenticated WITH CHECK ((auth.uid() = requester_id));
CREATE POLICY "Users can send connection requests" ON public.connections FOR INSERT TO public WITH CHECK ((auth.uid() = requester_id));
CREATE POLICY "Users can view own connections" ON public.connections FOR SELECT TO public USING (((auth.uid() = requester_id) OR (auth.uid() = recipient_id)));

-- content_reports
CREATE POLICY "Users can create reports" ON public.content_reports FOR INSERT TO public WITH CHECK ((reporter_id = auth.uid()));
CREATE POLICY "Users can view own reports" ON public.content_reports FOR SELECT TO public USING ((reporter_id = auth.uid()));

-- conversations
CREATE POLICY "conversations_insert_own" ON public.conversations FOR INSERT TO public WITH CHECK (((participant_1 = auth.uid()) OR (participant_2 = auth.uid())));
CREATE POLICY "conversations_select_own" ON public.conversations FOR SELECT TO public USING (((participant_1 = auth.uid()) OR (participant_2 = auth.uid())));

-- endorsements
CREATE POLICY "Anyone can view visible endorsements" ON public.endorsements FOR SELECT TO public USING ((is_visible = true));
CREATE POLICY "Recipients can update own endorsements" ON public.endorsements FOR UPDATE TO public USING ((recipient_id = auth.uid()));
CREATE POLICY "Users can create endorsements" ON public.endorsements FOR INSERT TO public WITH CHECK ((endorser_id = auth.uid()));
CREATE POLICY "endorsements_insert" ON public.endorsements FOR INSERT TO public WITH CHECK (((author_id = auth.uid()) OR (endorser_id = auth.uid())));
CREATE POLICY "endorsements_select" ON public.endorsements FOR SELECT TO public USING ((is_visible = true));
CREATE POLICY "endorsements_update" ON public.endorsements FOR UPDATE TO public USING (((author_id = auth.uid()) OR (endorser_id = auth.uid())));

-- interest_requests
CREATE POLICY "Caregiver manages own interest" ON public.interest_requests FOR ALL TO authenticated USING ((auth.uid() = caregiver_id)) WITH CHECK ((auth.uid() = caregiver_id));
CREATE POLICY "Family updates interests for own request" ON public.interest_requests FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM care_needs cr
  WHERE ((cr.id = interest_requests.request_id) AND (cr.member_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM care_needs cr
  WHERE ((cr.id = interest_requests.request_id) AND (cr.member_id = auth.uid())))));
CREATE POLICY "Family views interests for own request" ON public.interest_requests FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM care_needs cr
  WHERE ((cr.id = interest_requests.request_id) AND (cr.member_id = auth.uid())))));
CREATE POLICY "interest_requests_caregiver_all" ON public.interest_requests FOR ALL TO authenticated USING ((auth.uid() = caregiver_id)) WITH CHECK ((auth.uid() = caregiver_id));
CREATE POLICY "interest_requests_family_select" ON public.interest_requests FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM care_needs cr
  WHERE ((cr.id = interest_requests.request_id) AND (cr.member_id = auth.uid())))));
CREATE POLICY "interest_requests_family_update" ON public.interest_requests FOR UPDATE TO authenticated USING ((EXISTS ( SELECT 1
   FROM care_needs cr
  WHERE ((cr.id = interest_requests.request_id) AND (cr.member_id = auth.uid()))))) WITH CHECK ((EXISTS ( SELECT 1
   FROM care_needs cr
  WHERE ((cr.id = interest_requests.request_id) AND (cr.member_id = auth.uid())))));

-- invites
CREATE POLICY "Users can insert their own invites" ON public.invites FOR INSERT TO public WITH CHECK ((inviter_id = auth.uid()));
CREATE POLICY "Users can view their own invites" ON public.invites FOR SELECT TO public USING ((inviter_id = auth.uid()));

-- kids
CREATE POLICY "kids_delete_own" ON public.kids FOR DELETE TO authenticated USING ((user_id = auth.uid()));
CREATE POLICY "kids_insert_own" ON public.kids FOR INSERT TO authenticated WITH CHECK ((user_id = auth.uid()));
CREATE POLICY "kids_select_own" ON public.kids FOR SELECT TO authenticated USING ((user_id = auth.uid()));
CREATE POLICY "kids_update_own" ON public.kids FOR UPDATE TO authenticated USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));

-- members
CREATE POLICY "members_insert_own" ON public.members FOR INSERT TO authenticated WITH CHECK ((auth.uid() = id));
CREATE POLICY "members_select_for_matching" ON public.members FOR SELECT TO authenticated USING (true);
CREATE POLICY "members_select_own" ON public.members FOR SELECT TO authenticated USING ((auth.uid() = id));
CREATE POLICY "members_update_own" ON public.members FOR UPDATE TO authenticated USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));

-- messages
CREATE POLICY "messages_insert_participant" ON public.messages FOR INSERT TO public WITH CHECK (((sender_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM conversations c
  WHERE ((c.id = messages.conversation_id) AND ((c.participant_1 = auth.uid()) OR (c.participant_2 = auth.uid())))))));
CREATE POLICY "messages_select_participant" ON public.messages FOR SELECT TO public USING ((EXISTS ( SELECT 1
   FROM conversations c
  WHERE ((c.id = messages.conversation_id) AND ((c.participant_1 = auth.uid()) OR (c.participant_2 = auth.uid()))))));

-- notifications
CREATE POLICY "Anyone can create notifications" ON public.notifications FOR INSERT TO public WITH CHECK (true);
CREATE POLICY "Authenticated users can create notifications" ON public.notifications FOR INSERT TO public WITH CHECK ((auth.uid() IS NOT NULL));
CREATE POLICY "Users can delete own notifications" ON public.notifications FOR DELETE TO public USING ((user_id = auth.uid()));
CREATE POLICY "Users can update own notifications" ON public.notifications FOR UPDATE TO public USING ((user_id = auth.uid()));
CREATE POLICY "Users can view own notifications" ON public.notifications FOR SELECT TO public USING ((user_id = auth.uid()));
CREATE POLICY "Users read own notifications" ON public.notifications FOR SELECT TO public USING ((user_id = auth.uid()));
CREATE POLICY "Users update own notifications" ON public.notifications FOR UPDATE TO public USING ((user_id = auth.uid()));

-- post_comments
CREATE POLICY "Users can create comments" ON public.post_comments FOR INSERT TO public WITH CHECK ((author_id = auth.uid()));
CREATE POLICY "Users can delete own comments" ON public.post_comments FOR DELETE TO public USING ((author_id = auth.uid()));
CREATE POLICY "Users can update own comments" ON public.post_comments FOR UPDATE TO public USING ((author_id = auth.uid()));
CREATE POLICY "Users can view comments" ON public.post_comments FOR SELECT TO public USING (true);

-- post_likes
CREATE POLICY "Users can like posts" ON public.post_likes FOR INSERT TO public WITH CHECK ((user_id = auth.uid()));
CREATE POLICY "Users can unlike posts" ON public.post_likes FOR DELETE TO public USING ((user_id = auth.uid()));
CREATE POLICY "Users can view likes" ON public.post_likes FOR SELECT TO public USING (true);

-- post_reports
CREATE POLICY "Allow insertion for reporters" ON public.post_reports FOR INSERT TO authenticated WITH CHECK ((auth.uid() = reporter_id));

-- posts
CREATE POLICY "Allow delete for authors" ON public.posts FOR DELETE TO authenticated USING ((auth.uid() = author_id));
CREATE POLICY "Allow update for authors" ON public.posts FOR UPDATE TO authenticated USING ((auth.uid() = author_id));
CREATE POLICY "Posts are viewable by all authenticated users" ON public.posts FOR SELECT TO public USING ((auth.role() = 'authenticated'::text));
CREATE POLICY "Users can create own posts" ON public.posts FOR INSERT TO public WITH CHECK ((auth.uid() = author_id));
CREATE POLICY "Users can delete own posts" ON public.posts FOR DELETE TO public USING ((auth.uid() = author_id));
CREATE POLICY "Users can update own posts" ON public.posts FOR UPDATE TO public USING ((auth.uid() = author_id));

-- public_profiles
CREATE POLICY "read public profiles" ON public.public_profiles FOR SELECT TO authenticated USING (true);
CREATE POLICY "update own public profile" ON public.public_profiles FOR UPDATE TO authenticated USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "upsert own public profile" ON public.public_profiles FOR INSERT TO authenticated WITH CHECK ((auth.uid() = user_id));

-- saved_matches
CREATE POLICY "saved_matches_delete_own" ON public.saved_matches FOR DELETE TO public USING ((saver_id = auth.uid()));
CREATE POLICY "saved_matches_insert_own" ON public.saved_matches FOR INSERT TO public WITH CHECK ((saver_id = auth.uid()));
CREATE POLICY "saved_matches_select_own" ON public.saved_matches FOR SELECT TO public USING ((saver_id = auth.uid()));

-- user_preferences
CREATE POLICY "Users can insert own preferences" ON public.user_preferences FOR INSERT TO public WITH CHECK ((auth.uid() = user_id));
CREATE POLICY "Users can read own preferences" ON public.user_preferences FOR SELECT TO public USING ((auth.uid() = user_id));
CREATE POLICY "Users can update own preferences" ON public.user_preferences FOR UPDATE TO public USING ((auth.uid() = user_id));

-- waitlist
CREATE POLICY "Admin full access" ON public.waitlist FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY "Allow public signup" ON public.waitlist FOR INSERT TO anon, authenticated WITH CHECK (((email IS NOT NULL) AND (length(TRIM(BOTH FROM email)) >= 5)));
CREATE POLICY "Members view own" ON public.waitlist FOR SELECT TO authenticated USING ((email = (auth.jwt() ->> 'email'::text)));

