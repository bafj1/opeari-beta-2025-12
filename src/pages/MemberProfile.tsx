import { useState, useEffect, type CSSProperties } from 'react'
import { Link, useParams, useSearchParams, useNavigate } from 'react-router-dom'
import { Globe, Wind, PawPrint, Car, MapPin, Moon } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useViewer } from '../hooks/useViewer'
import { strings, useLang } from '../lib/i18n'
import { supabase } from '../lib/supabase'
import Toast from '../components/ui/Toast'
import { logAlphaEvent } from '../lib/analytics'
import { createNotification } from '../lib/notifications'
import { availabilityDaysOf, availabilityDetailOf, careTypeLabel, careTypePhrase, childrenDisplay, describeNeedSchedule, rateBasisSuffix } from '../lib/sitHelpers'
import { documentedCertificationLabels, certificationProofWording } from '../lib/certifications'
import { sendCareRequestForNeed, type SafetyBlock } from '../lib/careRequests'
import { SafetySendGate } from '../components/care-needs/SafetyMinimumPrompt'
import { isChildcareServiceType } from '../lib/serviceKinds'
import { specialtyDisplayLabel } from '../lib/specialties'
import PhotoLightbox from '../components/common/PhotoLightbox'
import { EmptyPear, HOME_PAGE_BACKGROUND, PearDisc, TALLY_CHIP } from '../components/Dashboard/homeChrome'
import { AGE_GROUPS } from '../lib/constants/careConstants'
import { arrangementLabel } from '../lib/caregiverPreferences'


type Schedule = Record<string, string[]>

// Helper to humanize care types (shared mapping — see sitHelpers)
function humanizeCareType(raw: string): string {
  return careTypePhrase(raw);
}

// Profile offerings (2026-12-05): the canonical caretaker-services
// values, in display order, and their profile labels. The stored
// night-nurse value renders as "Overnight newborn care" — never
// "night nurse" on a person's profile.
const OFFERING_VALUES = ['babysitting', 'nanny', 'live_in_nanny', 'birth_doula', 'postpartum_doula', 'night_nurse', 'pet_care'] as const;
function offeringLabel(value: string, t: ReturnType<typeof strings>): string {
  switch (value) {
    case 'babysitting': return t.profileOfferings.babysitting;
    case 'nanny': return t.profileOfferings.nanny;
    case 'live_in_nanny': return t.profileOfferings.liveInNanny;
    case 'birth_doula': return t.profileOfferings.birthDoula;
    case 'postpartum_doula': return t.profileOfferings.postpartumDoula;
    case 'night_nurse': return t.profileOfferings.overnightNewborn;
    case 'pet_care': return t.profileOfferings.petCare;
    default: return value;
  }
}

// Prod Schema: No JSONB for kids.
// Kids come from the kids table via the member_kids_display view
// (self + accepted connections only) — the single source of truth
// for this section. members.kids_ages is NOT used here: it holds
// ages, not birth years.
// Batch 4: one converted referral as get_referred_by returns it
// to the caregiver herself — the full words, never emailed.
interface OwnReferral {
  referrer_name: string
  note: string | null
  strength_tags: string[]
  duration: string | null
  children_ages: string[]
  created_at: string
}

interface Kid {
  id: string
  first_name?: string
  name?: string
  show_name?: boolean
  gender: string | null
  birth_month: number | null
  birth_year: number | null
  birthday?: string | null
  notes?: string
}

interface MemberData {
  id: string
  first_name: string
  last_name?: string
  // Profile pilot: the "goes by" name (members.preferred_name, from
  // migration 20261129001500 — not yet applied to the live DB, so
  // this is undefined until it ships; every read falls back to
  // first_name).
  preferred_name?: string
  role: string
  neighborhood: string
  zip_code: string
  bio: string
  privacy_show_full_name?: boolean
  privacy_show_location?: boolean

  // Caregiver facts merged from caregiver_profiles (profile pilot:
  // rate + transportation + experience belong in the top block, in
  // the Bambino order — identity, trust, rate, chips; the bio's
  // place in the order is the reorder's, up in the main card).
  cg_rate?: number | null
  // Profile notation pilot (2026-11-30): the child basis of the
  // rate, from caregiver_profiles.rate_basis_children (migration
  // 20261129001600 — not yet applied to the live DB, so this is
  // undefined/null until it ships; the rate then renders bare,
  // never annotated with an assumed basis).
  cg_rate_basis_children?: number | null
  transportation?: string | null
  years_experience?: string | null
  // Profile notation pilot: the structured experience facts that
  // feed the Experience card (caregiver_profiles columns that
  // already exist live: age_groups, certifications, education).
  cg_age_groups?: string[]
  cg_certifications?: string[]
  cg_education?: string | null
  // Reorder (2026-12-03): the cert keys with a proof document on
  // file, from get_caregiver_profile_facts — the display filter's
  // second lock (the RPC already filters; this keeps the rule
  // true even if a future caller hands this page a raw list).
  cg_proof_keys?: string[]
  // Profile offerings (2026-12-05): the FINAL "Care I offer"
  // display list, computed in get_caregiver_profile_facts — an
  // offering is present only when a visible endorsement names
  // it (endorsements.services). Undefined until the migration
  // ships; the row then simply does not render.
  cg_offerings?: string[]
  // The caretaker-set due-date window for doula / overnight
  // care ("March–May"), from the same RPC. Renders only when a
  // doula/overnight offering displays.
  cg_due_window?: string | null
  // Caretaker services step 3 (2026-12-05): the doula paperwork
  // facts (canonical keys) and the gate for showing them — both
  // from get_caregiver_profile_facts. The paperwork card renders
  // only when the gate is true and at least one fact is checked.
  cg_doula_paperwork?: string[]
  cg_has_doula_offering?: boolean
  // Preference intake (2026-12-08): her stated matching
  // preferences, from get_caregiver_profile_facts (migration
  // 20261208020000). They render inside the Services Offered
  // card, with services + rate — the Dec 3 order is untouched.
  // prefer_not_to_take_on is NOT among them: the RPC never
  // serves it to other members.
  cg_preferred_cities?: string[]
  cg_preferred_cities_custom?: string[]
  cg_max_travel_miles?: number | null
  cg_arrangement_types?: string[]
  cg_rate_2_children?: number | null
  cg_rate_3plus_children?: number | null
  cg_ideal_family?: string | null
  // Specialties (2026-12-08): the caregiver's stated experience
  // (canonical keys from src/lib/specialties.ts, plus free-text
  // "Other" entries in her own words), from the same RPC.
  // Displayed AS STATED — no proof gate, no endorsement gate;
  // that is what separates a specialty from a certification.
  cg_specialties?: string[]

  // Aliases from Prod Schema
  situation: string
  timeline: string

  // Safe Fields
  num_kids: number
  children_age_groups: string[]
  care_types: string[]
  availability_days: string[] // needed for preview schedule
  availability_blocks: string[]
  schedule_flexible: boolean
  languages: string[]

  // Detailed / Connected Only
  schedule: Schedule
  schedule_notes: string
  kids: Kid[] // Only present if connected, otherwise empty array

  // Preferences
  comfortable_with_pets?: boolean
  smoke_free_required?: boolean
  transportation_required?: boolean
  willing_to_travel?: boolean
  available_overnight?: boolean
  household_preferences?: string[]
  support_offered?: string[]
  has_transportation?: boolean
  can_lift_30lbs?: boolean
  comfortable_with_stairs?: boolean
  vetting_status?: string

  // Home details
  has_parking?: boolean
  has_stairs?: boolean
  has_yard?: boolean
  has_pool?: boolean
  has_pets?: boolean
  pet_types?: string[]
  home_type?: string
  home_allergies?: string[]
  home_allergy_notes?: string
  home_notes?: string

  email?: string
  phone?: string
  avatar_url?: string
  photo_url?: string
  instagram_handle?: string
  linkedin_handle?: string
  facebook_handle?: string
}

// Facelift pilot — Profile (round 10, matching the Home facelift):
// the care summary keepsake's card depth and washes, shared by every
// profile card so a profile reads as the same family as the homes
// and the summary. Skin only — structure, copy and behavior are the
// profile pilot's.
const KEEPSAKE_SHADOW = '0 10px 32px rgba(30, 107, 78, 0.14)'
const PRIMARY_SHADOW = '0 6px 16px rgba(30, 107, 78, 0.28)'
const PROFILE_CARD: CSSProperties = {
  background: '#fff', borderRadius: 24,
  border: '1px solid #8BD7C7', boxShadow: KEEPSAKE_SHADOW,
}
const PROFILE_CARD_INNER: CSSProperties = {
  background: '#FFFAF5', borderRadius: 20,
  border: '1px solid rgba(139, 215, 199, 0.55)',
}
const TALLY_WASH = '#e8f5f0'
const PEACH_WASH = 'linear-gradient(165deg, #FFF8F1 0%, #FDEFE3 100%)'

// Certifications: the normalizer and the proof rule live in
// lib/certifications (shared with Settings, where proof documents
// are filed). Since the 2026-12-03 reorder, cg_certifications
// holds ONLY the certifications with proof on file — the data
// layer (get_caregiver_profile_facts) filters the stated list to
// the documented ones before it ever reaches this page, and
// documentedCertificationLabels applies the same rule client-side
// as the second lock.

// Colors
const COLORS = {
  primary: '#1e6b4e',
  coral: '#F8C3B3',
  mint: '#d8f5e5',
  mintDark: '#8bd7c7',
  cream: '#fffaf5',
  text: '#1e6b4e',
  textMuted: '#4A6163',
}

export default function MemberProfile() {
  const { id } = useParams<{ id: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { viewer } = useViewer()
  // Profile offerings (2026-12-05): this page's older copy is
  // hardcoded English; the NEW strings (the "Care I offer" row,
  // the due-date line, the endorsement form's care picker) come
  // from the dictionary so they render in the viewer's language
  // from day one.
  const lang = useLang()
  const s = strings(lang)

  const [loading, setLoading] = useState(true)
  const [member, setMember] = useState<MemberData | null>(null)
  // Tap-to-enlarge for the profile photo (build #7).
  const [avatarViewer, setAvatarViewer] = useState<number | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [connectionStatus, setConnectionStatus] = useState<string | null>(null)
  const [incomingRequest, setIncomingRequest] = useState<string | null>(null) // ID of request if they sent it
  const [connectionCount, setConnectionCount] = useState(0)
  const [mutualCount, setMutualCount] = useState(0)
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null)
  const [endorsementCount, setEndorsementCount] = useState(0)
  // Profile pilot: the trust line's second count (completed care
  // sessions in this member's role) and the inviter, when a referral
  // record exists.
  const [completedSessions, setCompletedSessions] = useState(0)
  // Batch 4: the "Referred by" facts, from get_referred_by — the
  // count for everyone, the name only when the RPC hands one out
  // (referrer consented AND the viewer is the caregiver or her
  // connection), and the full referrals only for the caregiver
  // herself.
  const [referredBy, setReferredBy] = useState<{ count: number; name: string | null; label: string | null; own_referrals: OwnReferral[] | null } | null>(null)
  // Two-way referrals (2026-12-09): the family-side mirror — the
  // vouch label from get_family_standing_display, for a FAMILY's
  // profile. The RPC applies the referrer's attribution choice
  // (a private vouch returns no label at all) and the viewer
  // rule for real names; this state simply holds what it hands
  // out. The completed-session count rides the trust line's
  // existing chip, so only the label is fetched here.
  const [familyStandingLabel, setFamilyStandingLabel] = useState<string | null>(null)
  const [endorsements, setEndorsements] = useState<any[]>([])
  const [careNeeds, setCareNeeds] = useState<any[]>([])
  const [showEndorseForm, setShowEndorseForm] = useState(false)
  // Stars are settled out (2026-12-02): endorsements are words
  // and relationship, never a rating. No rating state exists.
  const [endorseText, setEndorseText] = useState('')
  const [endorseRelationship, setEndorseRelationship] = useState<string[]>([])
  // Profile offerings (2026-12-05): the kinds of care this
  // endorsement is FOR (endorsements.services) — what unlocks
  // the matching offering on the caregiver's profile.
  const [endorseServices, setEndorseServices] = useState<string[]>([])
  const [endorseSaving, setEndorseSaving] = useState(false)
  const [hasEndorsed, setHasEndorsed] = useState(false)
  const [existingEndorsement, setExistingEndorsement] = useState<any>(null)
  const [connectedSince, setConnectedSince] = useState<Date | null>(null)

  // "Send a care request" (parent viewing a connected caregiver):
  // the parent's own open needs + which of them were already sent here.
  const [myOpenNeeds, setMyOpenNeeds] = useState<any[] | null>(null)
  const [sentNeedIds, setSentNeedIds] = useState<Set<string>>(new Set())
  const [showNeedPicker, setShowNeedPicker] = useState(false)
  const [confirmNeedId, setConfirmNeedId] = useState<string | null>(null)
  const [sendingNeedId, setSendingNeedId] = useState<string | null>(null)
  const [safetyBlock, setSafetyBlock] = useState<SafetyBlock | null>(null)

  // Shared care history between the viewer and this member (build
  // #22). These hooks MUST live up here with the others: build #23
  // moved them from below the loading/not-found early returns, where
  // they ran only on the post-loading render — React's hooks
  // invariant ("rendered more hooks than during the previous
  // render") then crashed every profile into the error boundary.
  const [sharedCare, setSharedCare] = useState<{ count: number; latest: { id: string; sit_date: string | null; children_names: string | null } | null } | null>(null)

  // Batch 2: the trust context for THIS viewer looking at THIS
  // member — finished sessions together (and from which seat),
  // the member's total finished sessions, and mutual connections
  // (names only when the viewer is connected to the member, the
  // Referred-by rule, enforced inside get_member_trust_context).
  const [trustCtx, setTrustCtx] = useState<{ sessions_together: number; viewer_seat: string | null; total_sessions: number; mutual_count: number; mutual_names: string[] | null; connected: boolean } | null>(null)

  function computeCompatibility() {
    if (!viewer?.member || !member || !isConnected) return null;

    const my = viewer.member;
    const their = member;
    const signals: Array<{ icon: string; label: string; type: 'match' | 'info' }> = [];

    // 1. Shared languages
    const myLangs = (my.languages || []).map((l: string) => l.toLowerCase());
    const theirLangs = (their.languages || []).map((l: string) => l.toLowerCase());
    const sharedLangs = myLangs.filter((l: string) => theirLangs.includes(l));
    if (sharedLangs.length > 0 && sharedLangs.length < theirLangs.length) {
      // Only show if there's overlap but not everything matches (that's boring)
      const formatted = sharedLangs.map((l: string) => l.charAt(0).toUpperCase() + l.slice(1));
      signals.push({ icon: 'language', label: `You both speak ${formatted.join(' & ')} `, type: 'match' });
    }

    // 2. Schedule day overlap — PARENT profiles only. On a
    // caregiver's profile the Availability section states the
    // overlap in its one place (reorder, 2026-12-03: the overlap
    // fact lives in exactly one place per page, never repeated
    // across the stats row, a fit chip and a summary line as it
    // used to be).
    const myDays = my.availability_days || [];
    const theirDays = their.availability_days || [];
    const sharedDays = myDays.filter((d: string) => theirDays.includes(d));
    if (their.role !== 'caregiver' && their.role !== 'both' && sharedDays.length > 0 && myDays.length > 0 && theirDays.length > 0) {
      const dayNames: Record<string, string> = {
        mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday',
        thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday'
      };
      if (sharedDays.length <= 3) {
        const names = sharedDays.map((d: string) => dayNames[d] || d);
        signals.push({ icon: 'calendar', label: `${names.join(', ')} overlap`, type: 'match' });
      } else {
        signals.push({ icon: 'calendar', label: `${sharedDays.length} days of schedule overlap`, type: 'match' });
      }
    }

    // 3. Age group alignment (my kids need care → they can provide for that age)
    const myNeeds = (my.matching_prefs as any)?.age_ranges_need || my.children_age_groups || [];
    const theirProvides = (their as any).children_age_groups || [];
    // For now, just check if they share age groups (both have toddlers = likely good match)
    const ageGroupLabels: Record<string, string> = {
      infants: 'infants', toddlers: 'toddlers', preschool: 'preschoolers',
      school_age: 'school-age kids', teens: 'teens',
      'Infant (0-1)': 'infants', 'Toddler (1-3)': 'toddlers',
      'Preschool (3-5)': 'preschoolers', 'School Age (5-12)': 'school-age kids'
    };
    const sharedAgeGroups = myNeeds.filter((a: string) => theirProvides.includes(a));
    if (sharedAgeGroups.length > 0) {
      const label = ageGroupLabels[sharedAgeGroups[0]] || sharedAgeGroups[0];
      signals.push({ icon: 'baby', label: `Both have ${label} `, type: 'match' });
    }

    // (The old "shared support offered" signal is gone with the
    // profile pilot: "What I can offer" is a parked shared-care
    // field and no longer surfaces anywhere on profiles.)

    // 5. Care type alignment
    const myCareTypes = my.care_types || [];
    const theirCareTypes = their.care_types || [];
    const sharedCare = myCareTypes.filter((c: string) => theirCareTypes.includes(c));
    if (sharedCare.length > 0) {
      const careLabels: Record<string, string> = {
        'babysitter': 'babysitter', 'nanny': 'nanny', 'nanny-share': 'nanny share',
        'mothers-helper': "mother's helper", 'backup-care': 'backup care',
        'household-manager': 'household manager', 'special-needs': 'special needs care'
      };
      const label = careLabels[sharedCare[0]] || sharedCare[0].replace(/-/g, ' ');
      signals.push({ icon: 'sparkles', label: `Both looking for a ${label}`, type: 'match' });
    }

    // 6. Lifestyle compatibility
    if (my.smoke_free_required && their.smoke_free_required) {
      signals.push({ icon: 'smoke-free', label: 'Both prefer smoke-free', type: 'match' });
    }
    if (my.comfortable_with_pets && their.comfortable_with_pets) {
      signals.push({ icon: 'pets', label: 'Both comfortable with pets', type: 'match' });
    }

    // Cap at 4 signals to keep it clean
    return signals.slice(0, 4);
  }



  useEffect(() => {
    if (!id) return
    loadMember()
  }, [id, user]) // Re-load if user changes (login)

  // Arriving from an endorsement request notification
  // (/member/<id>?endorse=1) opens the endorsement form directly.
  useEffect(() => {
    if (searchParams.get('endorse') === '1' && connectionStatus === 'accepted' && !hasEndorsed) {
      setShowEndorseForm(true)
    }
  }, [searchParams, connectionStatus, hasEndorsed])

  // Care History data (build #22, relocated in build #23): sits
  // where the viewer and this member are on opposite sides (either
  // direction, co-parent included). The block this feeds used to be
  // a static placeholder that claimed nothing was saved even after
  // completed bookings.
  useEffect(() => {
    const myId = viewer?.member?.id;
    if (connectionStatus !== 'accepted' || !myId || !id || myId === id) { setSharedCare(null); return; }
    let cancelled = false;
    (async () => {
      const pair = `and(family_member_id.eq.${myId},caregiver_member_id.eq.${id}),and(family_member_id.eq.${id},caregiver_member_id.eq.${myId}),and(co_parent_member_id.eq.${myId},caregiver_member_id.eq.${id}),and(co_parent_member_id.eq.${id},caregiver_member_id.eq.${myId})`;
      const { data } = await supabase
        .from('sits')
        .select('id, sit_date, children_names, status')
        .or(pair)
        .in('status', ['confirmed', 'in_progress', 'completed'])
        .order('sit_date', { ascending: false, nullsFirst: false });
      if (cancelled) return;
      const rows = data || [];
      setSharedCare({ count: rows.length, latest: rows[0] ? { id: rows[0].id, sit_date: rows[0].sit_date, children_names: rows[0].children_names } : null });
    })();
    return () => { cancelled = true; };
  }, [connectionStatus, viewer?.member?.id, id])

  // Batch 2: fetch the trust context once the viewer and the
  // member are both known. The same call feeds the header's
  // completed-sessions chip (total_sessions) — replacing the old
  // RLS-bound count, which read zero for non-participants.
  useEffect(() => {
    const myId = viewer?.member?.id;
    if (!myId || !id || myId === id) { setTrustCtx(null); return; }
    let cancelled = false;
    (async () => {
      const { data } = await supabase.rpc('get_member_trust_context', { p_member_id: id });
      if (cancelled || !data) return;
      const ctx = data as { sessions_together: number; viewer_seat: string | null; total_sessions: number; mutual_count: number; mutual_names: string[] | null; connected: boolean };
      setTrustCtx(ctx);
      if (typeof ctx.total_sessions === 'number') setCompletedSessions(ctx.total_sessions);
    })();
    return () => { cancelled = true; };
  }, [viewer?.member?.id, id])

  async function handleSendCareRequest(need: any) {
    if (!user || !member || sendingNeedId) return
    setSendingNeedId(need.id)
    try {
      const { error, safetyBlock: block } = await sendCareRequestForNeed({
        familyId: user.id,
        familyName: { first_name: viewer?.member?.first_name, last_name: viewer?.member?.last_name },
        need,
        recipientId: member.id,
      })
      setSafetyBlock(block ?? null)
      if (block) return
      if (!error) {
        setSentNeedIds(prev => new Set(prev).add(need.id))
        setConfirmNeedId(null)
        setToast({ message: `Request sent to ${member.first_name}.`, type: 'success' })
      } else {
        setToast({ message: 'That request could not be sent. Please try again.', type: 'error' })
      }
    } finally {
      setSendingNeedId(null)
    }
  }

  async function loadMember() {
    try {
      setLoading(true)

      // 1. Check Connection Status FIRST
      let status = 'none'
      let incomingReqId: string | null = null

      if (user) {
        try {
          const { data: statusData } = await supabase.rpc('get_connection_status', {
            user_a: user.id,
            user_b: id
          });
          if (statusData) status = statusData;

          // Check for incoming request
          if (status === 'pending') {
            const { data: inc } = await supabase
              .from('connections')
              .select('id')
              .eq('requester_id', id)
              .eq('recipient_id', user.id)
              .eq('status', 'pending')
              .maybeSingle();
            if (inc) incomingReqId = inc.id;
          }
        } catch (e) {
          console.log('Connection check skipped/failed', e)
        }
      }

      setConnectionStatus(status === 'none' ? null : status)
      setIncomingRequest(incomingReqId)

      // Fetch connection date if accepted
      if (status === 'accepted' && user) {
        try {
          const { data: connData } = await supabase
            .from('connections')
            .select('updated_at')
            .or(`and(requester_id.eq.${user.id},recipient_id.eq.${id}),and(requester_id.eq.${id},recipient_id.eq.${user.id})`)
            .eq('status', 'accepted')
            .maybeSingle();
          if (connData?.updated_at) {
            setConnectedSince(new Date(connData.updated_at));
          }
        } catch { /* ignore */ }
      }

      // 2. Fetch Member Data based on Status
      let dataToUse: any = null;
      let isFullProfile = false;

      // If ACCEPTED or SELF -> fetch FULL profile from members_connected (view returns specific cols basically SELECT * FROM members)
      if (status === 'accepted' || (user && user.id === id)) {
        isFullProfile = true;
        const { data: connectedData, error: connectedError } = await supabase
          .from('members_connected')
          .select('*') // members_connected view filters cols, but let's select all available
          .eq('id', id)
          .single()

        if (!connectedError && connectedData) {
          dataToUse = connectedData;

          // Children come from the kids table ONLY, via the
          // member_kids_display view — the one read path gated for
          // self + accepted connections (the kids table's own RLS is
          // owner/sit-participants only, so a direct query returns
          // nothing for a connected viewer). There is deliberately no
          // members.kids_ages fallback: that array holds ages, not
          // birth years, and reading it as years produced "2024 years
          // old" on this page.
          try {
            const { data: kidsData } = await supabase
              .from('member_kids_display')
              .select('*')
              .eq('user_id', id)

            if (kidsData && kidsData.length > 0) {
              dataToUse.kids_table = kidsData;
            }
          } catch (e) { /* ignore */ }
        }
      }

      // If NOT connected or fetch failed -> fetch PREVIEW
      if (!dataToUse) {
        isFullProfile = false;
        const { data: previewData, error: previewError } = await supabase
          .from('members_preview')
          // Build #22 visibility tiers: children are connection-only —
          // the preview tier no longer even FETCHES child counts or
          // age groups for non-connections (they were never rendered
          // here, but the data shouldn't travel either).
          // Reorder fix (2026-12-03): zip_code is NOT in this list.
          // The tightened members_preview carries no ZIP (the
          // neighborhood line is the settled preview location),
          // and naming it here made PostgREST reject the whole
          // select — a signed-in non-connection opening any member
          // profile got "Family not found". The list below is
          // exactly the view's columns this page renders.
          .select(`
          id, first_name, role, neighborhood, bio,
    care_types,
    availability_days, availability_blocks,
    schedule_flexible, languages, situation, timeline,
    privacy_show_location
      `)
          .eq('id', id)
          .single()

        if (previewError) throw previewError
        dataToUse = previewData;
      }

      if (!dataToUse) throw new Error('Member not found');

      // 3. Construct Member Object
      let kidsArray: Kid[] = [];

      if (isFullProfile) {
        // Single source of truth: the kids table (via the gated view
        // above). No other member field feeds this section.
        if (dataToUse.kids_table && dataToUse.kids_table.length > 0) {
          kidsArray = dataToUse.kids_table.map((k: any) => ({
            id: k.id,
            first_name: k.first_name || null,
            name: k.name,
            show_name: k.show_name,
            birthday: k.birthday || null,
            birth_year: k.birth_year ? k.birth_year : (k.birthday ? new Date(k.birthday).getFullYear() : null),
            birth_month: k.birth_month || (k.birthday ? new Date(k.birthday).getMonth() + 1 : null),
            gender: k.gender || null,
            notes: k.notes
          }))
        }
      }

      const fullMember: MemberData = {
        id: dataToUse.id,
        first_name: dataToUse.first_name || 'Family',
        preferred_name: dataToUse.preferred_name || undefined,
        last_name: dataToUse.last_name || '',
        role: dataToUse.role || 'family',
        neighborhood: dataToUse.neighborhood || '',
        zip_code: dataToUse.zip_code || '',
        bio: dataToUse.bio || '',

        situation: dataToUse.situation || '',
        timeline: dataToUse.timeline || '',

        num_kids: dataToUse.num_kids || 0,
        children_age_groups: dataToUse.children_age_groups || [],
        care_types: dataToUse.care_types || [],
        availability_days: dataToUse.availability_days || [],
        availability_blocks: dataToUse.availability_blocks || [],
        schedule_flexible: dataToUse.schedule_flexible || false,
        languages: dataToUse.languages || [],

        // Detailed
        schedule: dataToUse.schedule || {},
        schedule_notes: dataToUse.schedule_notes || '',
        kids: kidsArray,

        // Preferences (only present in members_connected usually)
        comfortable_with_pets: dataToUse.comfortable_with_pets,
        smoke_free_required: dataToUse.smoke_free_required,
        transportation_required: dataToUse.transportation_required,
        willing_to_travel: dataToUse.willing_to_travel,
        available_overnight: dataToUse.available_overnight,

        // Socials
        instagram_handle: dataToUse.instagram_handle,
        linkedin_handle: dataToUse.linkedin_handle,
        facebook_handle: dataToUse.facebook_handle,
        privacy_show_full_name: dataToUse.privacy_show_full_name,
        // Profile pilot fix: privacy_show_location was never copied
        // into the constructed member object, so the neighborhood
        // line in the hero could never render even when the member
        // had location sharing on. Copy it like its sibling flag.
        privacy_show_location: dataToUse.privacy_show_location,
        support_offered: dataToUse.support_offered || [],

        // Avatar
        avatar_url: dataToUse.avatar_url,
        photo_url: dataToUse.photo_url,

        // Additional preferences
        has_transportation: dataToUse.has_transportation,
        can_lift_30lbs: dataToUse.can_lift_30lbs,
        comfortable_with_stairs: dataToUse.comfortable_with_stairs,
        vetting_status: dataToUse.vetting_status,

        // Home details
        has_parking: dataToUse.has_parking,
        has_stairs: dataToUse.has_stairs,
        has_yard: dataToUse.has_yard,
        has_pool: dataToUse.has_pool,
        has_pets: dataToUse.has_pets,
        pet_types: dataToUse.pet_types || [],
        home_type: dataToUse.home_type,
        home_allergies: dataToUse.home_allergies || [],
        home_allergy_notes: dataToUse.home_allergy_notes,
        home_notes: dataToUse.home_notes,
      }

      // Caregiver facts live on caregiver_profiles — merge them in
      // so the profile shows everything she set: languages, and
      // (profile pilot) the rate, transportation and experience
      // that render in the decision order.
      //
      // Reorder (2026-12-03): the read goes through
      // get_caregiver_profile_facts, the one data-layer door.
      // caregiver_profiles is own-row-only under RLS, so the old
      // direct selects silently returned nothing for every other
      // viewer — the rate and experience rendered only on the
      // caregiver's own screen. The RPC returns the facts under
      // the members_preview row rule, the rate's child basis in the
      // same call (it rides along now; no separate fragile query),
      // and certifications ALREADY filtered to the ones with proof
      // on file.
      if ((dataToUse.role === 'caregiver' || dataToUse.role === 'both')) {
        try {
          const { data: facts } = await supabase.rpc('get_caregiver_profile_facts', { p_member_id: dataToUse.id });
          if (facts) {
            const f = facts as any;
            if (Array.isArray(f.languages) && f.languages.length > 0) {
              const merged = [...(fullMember.languages || [])];
              for (const l of f.languages as string[]) {
                if (!merged.some(x => x.toLowerCase() === l.toLowerCase())) merged.push(l);
              }
              fullMember.languages = merged;
            }
            if (f.hourly_rate != null && f.hourly_rate !== '') {
              const rate = Number(f.hourly_rate);
              if (!Number.isNaN(rate)) fullMember.cg_rate = rate;
            }
            const basis = f.rate_basis_children;
            if (typeof basis === 'number' && Number.isInteger(basis) && basis >= 1 && basis <= 12) {
              fullMember.cg_rate_basis_children = basis;
            }
            fullMember.transportation = f.transportation || null;
            fullMember.years_experience = f.years_experience || null;
            fullMember.cg_age_groups = Array.isArray(f.age_groups) ? f.age_groups : [];
            fullMember.cg_proof_keys = Array.isArray(f.proof_cert_keys) ? f.proof_cert_keys : [];
            // The RPC's list is documented-only already; the
            // client-side filter is the second lock on the same
            // rule (proof on file, or it does not display).
            fullMember.cg_certifications = documentedCertificationLabels(f.certifications, fullMember.cg_proof_keys);
            fullMember.cg_education = f.education || null;
            // Profile offerings (2026-12-05): the proof-gated
            // display list + the due-date window, from the same
            // RPC (migration 20261205050000). Absent on an
            // un-migrated database — both stay unset and nothing
            // new renders.
            fullMember.cg_offerings = Array.isArray(f.offerings) ? f.offerings : [];
            fullMember.cg_due_window = f.due_window || null;
            // Step 3: the doula paperwork facts ride the same
            // door. The RPC filters the stored list to the
            // canonical keys and computes the offering gate, so
            // this page only maps keys to words.
            fullMember.cg_doula_paperwork = Array.isArray(f.doula_paperwork) ? f.doula_paperwork : [];
            fullMember.cg_has_doula_offering = f.has_doula_offering === true;
            // Preference intake (2026-12-08): absent on an
            // un-migrated database — the fields stay unset and
            // nothing new renders.
            fullMember.cg_preferred_cities = Array.isArray(f.preferred_cities) ? f.preferred_cities : [];
            fullMember.cg_preferred_cities_custom = Array.isArray(f.preferred_cities_custom) ? f.preferred_cities_custom : [];
            fullMember.cg_max_travel_miles = f.max_travel_miles != null && !Number.isNaN(Number(f.max_travel_miles)) ? Number(f.max_travel_miles) : null;
            fullMember.cg_arrangement_types = Array.isArray(f.arrangement_types) ? f.arrangement_types : [];
            fullMember.cg_rate_2_children = f.hourly_rate_2_children != null && !Number.isNaN(Number(f.hourly_rate_2_children)) ? Number(f.hourly_rate_2_children) : null;
            fullMember.cg_rate_3plus_children = f.hourly_rate_3plus_children != null && !Number.isNaN(Number(f.hourly_rate_3plus_children)) ? Number(f.hourly_rate_3plus_children) : null;
            fullMember.cg_ideal_family = f.ideal_family || null;
            // Specialties (2026-12-08): stated experience rides
            // the same door. Absent on an un-migrated database —
            // the list stays unset and nothing new renders.
            fullMember.cg_specialties = Array.isArray(f.specialties) ? f.specialties : [];
          }
        } catch { /* caregiver facts are additive only */ }
      }

      // Profile pilot: completed care sessions in this member's role
      // (the trust line's second count). Batch 2: the count no
      // longer comes from this query — sits are participants-only
      // under RLS, so a signed-in stranger's count silently read
      // zero for exactly the profiles the trust line serves. The
      // get_member_trust_context effect below now supplies it
      // (total_sessions), counted at the data layer.

      // Batch 4: "Referred by" — one door (get_referred_by). The
      // rule lives in the RPC: the count spans the in-app ledger
      // and converted link referrals; a name comes back only when
      // the referrer consented AND the viewer is the caregiver or
      // her connection; the full referral text comes back only for
      // the caregiver herself. Best-effort: no facts, no line.
      if (dataToUse.role === 'caregiver' || dataToUse.role === 'both') {
        try {
          const { data: rb } = await supabase.rpc('get_referred_by', { p_caregiver_id: dataToUse.id });
          if (rb && typeof rb.count === 'number') {
            setReferredBy({
              count: rb.count,
              name: rb.name || null,
              label: rb.label || null,
              own_referrals: Array.isArray(rb.own_referrals) ? rb.own_referrals : null,
            });
          }
        } catch { /* additive only */ }
      }

      // Two-way referrals (2026-12-09): a family's standing
      // signal — who vouched for them, in the exact words the
      // referrer's attribution choice permits. Best-effort like
      // the caregiver line above: no label, no line.
      if (dataToUse.role === 'family' || dataToUse.role === 'parent' || dataToUse.role === 'both') {
        try {
          const { data: fs } = await supabase.rpc('get_family_standing_display', { p_family_id: dataToUse.id });
          const label = (fs as { label?: unknown } | null)?.label;
          if (typeof label === 'string' && label) setFamilyStandingLabel(label);
        } catch { /* additive only */ }
      }

      setMember(fullMember)

      // Fetch Connection Stats
      const { data: countData } = await supabase.rpc('get_connection_count', { user_id: id });
      setConnectionCount(countData || 0);

      if (user) {
        const { data: mutualData } = await supabase.rpc('get_mutual_connections', {
          user_a: user.id,
          user_b: id
        });
        setMutualCount(mutualData || 0);
      }

      // Fetch Endorsements with author details
      try {
        // Attribution (2026-12-07): endorser_name + attribution_choice
        // ride the select so a referral endorsement can render under
        // the label the family chose. Garnish discipline: the columns
        // land in migration 20261207030000 — a deploy ahead of it
        // retries with the legacy select, so endorsements render
        // exactly as before rather than not at all.
        let { data: endorseData, error: endorseError } = await supabase
          .from('endorsements')
          .select(`
            id, rating, text, relationship, created_at, endorser_name, attribution_choice,
            author:members!endorsements_author_id_fkey(first_name, last_name, avatar_url)
          `)
          .eq('recipient_id', id)
          .eq('is_visible', true)
          .order('created_at', { ascending: false })
          .limit(5);
        if (endorseError) {
          const retry = await supabase
            .from('endorsements')
            .select(`
              id, rating, text, relationship, created_at,
              author:members!endorsements_author_id_fkey(first_name, last_name, avatar_url)
            `)
            .eq('recipient_id', id)
            .eq('is_visible', true)
            .order('created_at', { ascending: false })
            .limit(5);
          // The legacy rows simply lack the two garnish
          // properties (undefined at runtime) — the card render
          // already tolerates that; the cast tells the compiler.
          endorseData = retry.data as typeof endorseData;
        }
        if (endorseData) {
          setEndorsementCount(endorseData.length);
          setEndorsements(endorseData);
        }
      } catch { /* endorsements table might not exist yet */ }

      // Check if current user already endorsed this member
      if (user) {
        try {
          const { data: myEndorsement } = await supabase
            .from('endorsements')
            .select('id, rating, text, relationship, services')
            .eq('author_id', user.id)
            .eq('recipient_id', id)
            .maybeSingle();
          if (myEndorsement) {
            setHasEndorsed(true);
            setExistingEndorsement(myEndorsement);
            // Profile offerings (2026-12-05): prefill the care
            // picker with what this endorsement already names,
            // so editing an endorsement never silently drops
            // its offerings.
            setEndorseServices(Array.isArray((myEndorsement as any).services) ? (myEndorsement as any).services : []);
          }
        } catch { /* table might not exist */ }
      }

      // Fetch care needs for connected profiles
      if (status === 'accepted') {
        try {
          const { data: needs } = await supabase
            .from('care_needs')
            .select('id, name, care_type, service_type, days_needed, time_windows, status, is_active, notes_for_caregiver, children_display, start_date, end_date, start_time, end_time, duration_type')
            .eq('member_id', id)
            .eq('is_active', true);
          // Caretaker-services (2026-12-05): concierge kinds are
          // matched by the Opeari team by hand — they never appear
          // on a member's profile for other members to see.
          setCareNeeds((needs || []).filter(n => isChildcareServiceType(n.service_type)));
        } catch { /* care_needs table might not exist */ }
      }

      // My own open needs + what I already sent this member (for the
      // "Send a care request" action on a caregiver's profile).
      if (status === 'accepted' && user && user.id !== id) {
        try {
          const { data: myNeeds } = await supabase
            .from('care_needs')
            .select('id, member_id, service_type, duration_type, start_date, end_date, days_needed, start_time, end_time, notes_for_caregiver, status, is_active')
            .eq('member_id', user.id)
            .eq('status', 'open')
            .eq('is_active', true)
            .order('start_date', { ascending: true });
          // Only childcare needs can be sent to a caregiver —
          // concierge kinds are matched by hand and are not offered
          // in this picker (the send generator refuses them too).
          setMyOpenNeeds((myNeeds || []).filter(n => isChildcareServiceType(n.service_type)));
          const { data: sent } = await supabase
            .from('notifications')
            .select('care_need_id')
            .eq('from_user_id', user.id)
            .eq('user_id', id)
            .eq('type', 'care_need')
            .not('care_need_id', 'is', null);
          setSentNeedIds(new Set((sent || []).map(n => n.care_need_id)));
        } catch { /* action simply stays hidden */ }
      }

    } catch (err) {
      console.error('Error loading member:', err)
    } finally {
      setLoading(false)
    }
  }

  async function handleEndorse() {
    if (!user || !member) return;
    if (!endorseText.trim() && endorseRelationship.length === 0) return;
    setEndorseSaving(true);
    try {
      if (hasEndorsed && existingEndorsement) {
        // UPDATE existing
        const { error } = await supabase
          .from('endorsements')
          .update({
            text: endorseText.trim(),
            relationship: endorseRelationship,
            services: endorseServices,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingEndorsement.id);
        if (error) throw error;
        setToast({ message: 'Endorsement updated!', type: 'success' });
      } else {
        // INSERT new
        const { error } = await supabase.from('endorsements').insert({
          author_id: user.id,
          recipient_id: member.id,
          rating: null,
          text: endorseText.trim(),
          relationship: endorseRelationship,
          services: endorseServices,
        });
        if (error) throw error;
        setToast({ message: 'Endorsement submitted!', type: 'success' });
      }
      setHasEndorsed(true);
      setShowEndorseForm(false);
      setTimeout(() => setToast(null), 3000);
      loadMember(); // Refresh data
    } catch (err: any) {
      console.error('Endorse error:', err);
      setToast({ message: 'Could not save endorsement.', type: 'error' });
      setTimeout(() => setToast(null), 3000);
    } finally {
      setEndorseSaving(false);
    }
  }

  async function handleConnect() {
    if (!user || !member) return

    logAlphaEvent('request_to_chat_click', {
      targetId: member.id,
      urgency: member.timeline
    })

    setConnecting(true)
    try {
      const { error } = await supabase
        .from('connections')
        .insert({
          requester_id: user.id,
          recipient_id: member.id,
          status: 'pending',
        })

      if (error) throw error

      setConnectionStatus('pending')
      setToast({ message: 'Request sent!', type: 'success' })

      // Notify recipient
      await createNotification({
        userId: member.id,
        type: 'connection_request',
        title: 'New connection request',
        body: `${user.user_metadata?.first_name || 'Someone'} wants to connect with you`,
        fromUserId: user.id,
        link: `/member/${user.id}`,
      })
    } catch (err: any) {
      if (err.code === '23505') {
        console.warn('Connection already exists, treating as pending');
        setConnectionStatus('pending');
      } else {
        console.error('Connection error:', err)
        setToast({ message: 'Could not send connection request. Please try again.', type: 'error' })
      }
    } finally {
      setConnecting(false)
    }
  }

  async function handleAccept() {
    if (!incomingRequest) return;
    setConnecting(true);
    try {
      const { error } = await supabase
        .from('connections')
        .update({ status: 'accepted', updated_at: new Date().toISOString() })
        .eq('id', incomingRequest);

      if (error) throw error;

      setConnectionStatus('accepted');
      setIncomingRequest(null);
      setToast({ message: 'Connection accepted!', type: 'success' });

      // Notify requester (member.id is the one we are viewing, which is the requester in this context?)
      // Wait, if I am viewing a profile and I have an incoming request FROM them, then member.id IS the requester.
      // Yes, in handleAccept: incomingRequest is the ID of the connection where requester_id = id (the profile we are viewing).
      // So notifying member.id is correct.

      if (member) {
        await createNotification({
          userId: member.id,
          type: 'connection_accepted',
          title: 'Connection accepted',
          body: `${user?.user_metadata?.first_name || 'Someone'} accepted your connection request`,
          fromUserId: user?.id,
          link: `/member/${user?.id}`,
        });
      }

      // Refresh to get full data (unlock profile)
      loadMember();
    } catch (err) {
      console.error('Accept error', err);
      setToast({ message: 'Failed to accept. Try again.', type: 'error' });
    } finally {
      setConnecting(false);
    }
  }

  async function handleDecline() {
    if (!incomingRequest) return;
    setConnecting(true);
    try {
      const { error } = await supabase
        .from('connections')
        .update({ status: 'declined', updated_at: new Date().toISOString() })
        .eq('id', incomingRequest);

      if (error) throw error;

      setConnectionStatus(null);
      setIncomingRequest(null);
      setToast({ message: 'Request declined.', type: 'info' });
    } catch (err) {
      console.error('Decline error', err);
    } finally {
      setConnecting(false);
    }
  }



  if (loading) {
    return (
      <>
        <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: '#FFFAF5' }}>
          <div style={{ color: COLORS.primary }} className="font-semibold animate-pulse">Loading profile...</div>
        </div>
      </>
    )
  }

  if (!member) {
    return (
      <>
        <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: '#FFFAF5' }}>
          <div className="text-center">
            <p style={{ color: COLORS.textMuted }} className="mb-4">Family not found</p>
            <Link to="/build-your-village" style={{ color: COLORS.coral }} className="font-semibold hover:underline">
              ← Back to matches
            </Link>
          </div>
        </div>
      </>
    )
  }



  const isConnected = connectionStatus === 'accepted';

  const isCaregiver = member.role === 'caregiver';

  // Schedule overlap
  const viewerDays = availabilityDaysOf(viewer?.member);
  const memberDays = availabilityDaysOf(member);
  const availDetail = availabilityDetailOf(member);
  // Profile offerings (2026-12-05): the proof-gated display list
  // from get_caregiver_profile_facts, and the due-date line that
  // rides in the Availability section when a doula/overnight
  // offering displays and the caretaker set a window. A doula
  // may have no day bubbles at all — the due line can be the
  // section's only content, so it joins the section's render
  // condition below.
  const cgOfferings: string[] = Array.isArray(member.cg_offerings) ? member.cg_offerings : [];
  // Preference intake (2026-12-08): her stated preferences, for
  // the block inside the Services Offered card. Cities combine
  // the canonical picks and her own additions, in her order.
  const cgCities: string[] = [
    ...(Array.isArray(member.cg_preferred_cities) ? member.cg_preferred_cities : []),
    ...(Array.isArray(member.cg_preferred_cities_custom) ? member.cg_preferred_cities_custom : []),
  ];
  const cgArrangements: string[] = Array.isArray(member.cg_arrangement_types) ? member.cg_arrangement_types : [];
  const cgTierRates: { label: string; rate: number }[] = [
    ...(member.cg_rate != null ? [{ label: '1 child', rate: member.cg_rate }] : []),
    ...(member.cg_rate_2_children != null ? [{ label: '2 children', rate: member.cg_rate_2_children }] : []),
    ...(member.cg_rate_3plus_children != null ? [{ label: '3+ children', rate: member.cg_rate_3plus_children }] : []),
  ];
  const hasCgPrefs = isCaregiver && (cgCities.length > 0 || member.cg_max_travel_miles != null
    || cgArrangements.length > 0 || cgTierRates.length > 1 || !!member.cg_ideal_family);
  // Specialties (2026-12-08): her stated experience, rendered
  // as stated inside the Services Offered card, under the
  // endorsed "Care I offer" kinds — kinds say what she offers,
  // specialties say what she is especially good at.
  const cgSpecialties: string[] = Array.isArray(member.cg_specialties) ? member.cg_specialties : [];
  const hasDoulaOffering = cgOfferings.some(o => o === 'birth_doula' || o === 'postpartum_doula' || o === 'night_nurse');
  const dueLine = hasDoulaOffering && member.cg_due_window
    ? `${s.profileOfferings.duePrefix} ${member.cg_due_window}`
    : null;
  const overlapDays = viewerDays.filter((d: string) => memberDays.includes(d));
  const DAY_MAP = [
    { key: 'mon', label: 'M', full: 'Mon' },
    { key: 'tue', label: 'T', full: 'Tue' },
    { key: 'wed', label: 'W', full: 'Wed' },
    { key: 'thu', label: 'T', full: 'Thu' },
    { key: 'fri', label: 'F', full: 'Fri' },
    { key: 'sat', label: 'S', full: 'Sat' },
    { key: 'sun', label: 'S', full: 'Sun' },
  ];

  const signals = computeCompatibility() || [];

  // Socials privacy (standing rule, 2026-11-29): social links render
  // ONLY for an accepted connection or the profile's owner. The
  // preview tier never even fetches the handles; this gate is the
  // explicit second lock on the connected tier.
  const isSelf = !!user && user.id === member.id;
  // Fix pass (Round 5 F-B1): the socials opt-in must be the
  // PROFILE OWNER's explicit choice — an absent flag (pre-migration
  // row) hides the card from connections exactly like false does.
  // The owner always sees their own handles.
  const canSeeSocials = isSelf || (isConnected && (member as any)?.privacy_show_socials === true);

  // Profile pilot: the structured chips that sit under the rate —
  // languages and transportation as scannable facts, not prose.
  const transportLabel = (() => {
    const t = (member.transportation || '').trim();
    if (t && t !== 'none') {
      if (t === 'own_car') return 'Own car';
      const human = t.replace(/_/g, ' ');
      return human.charAt(0).toUpperCase() + human.slice(1);
    }
    if (member.has_transportation) return 'Has transportation';
    return null;
  })();
  // Profile notation pilot: experience moved OUT of the chip row
  // into its own card (below). Years render prominently there — a
  // bare number or range ("6", "10+", "5-10") gets the tally tile;
  // free-text years ("Former preschool aide") headline the card.
  const yearsDisplay = (() => {
    const y = (member.years_experience || '').trim();
    if (!y) return null;
    if (/^\d+\+?$/.test(y)) return { big: y as string | null, caption: y === '1' ? 'year of experience' : 'years of experience', text: null as string | null };
    if (/^\d+\s*-\s*\d+$/.test(y)) return { big: y.replace(/\s*-\s*/g, '–'), caption: 'years of experience', text: null as string | null };
    return { big: null as string | null, caption: '', text: y as string | null };
  })();
  const ageGroupLabels = (member.cg_age_groups || [])
    .map(v => AGE_GROUPS.find(g => g.value === v)?.label || v.replace(/_/g, ' '))
    .filter(Boolean);
  // Documented certifications only (the proof rule) — they render
  // in their own Certifications card, after the endorsements, no
  // longer inside Experience.
  const certificationLabels = member.cg_certifications || [];
  // Step 3 (2026-12-05): the doula paperwork facts. Keys come
  // pre-filtered to the canonical set by the data layer; the gate
  // (a doula/overnight offering) comes with them. Unknown keys
  // render nothing — a stored value without words here is never
  // shown raw.
  const DOULA_PAPERWORK_LABELS: Record<string, string> = {
    provides_receipts: 'Provides receipts for reimbursement',
    hsa_fsa_paperwork: 'HSA/FSA paperwork',
    employer_benefits: 'Employer benefits (Progyny, Carrot)',
    medi_cal_enrolled: 'Medi-Cal enrolled',
  };
  const doulaPaperworkLabels = (member.cg_has_doula_offering ? (member.cg_doula_paperwork || []) : [])
    .map(k => DOULA_PAPERWORK_LABELS[k])
    .filter(Boolean);
  const educationText = (member.cg_education || '').trim();
  const hasExperienceCard = isCaregiver && (!!yearsDisplay || ageGroupLabels.length > 0 || !!educationText);

  return (
    <>
      {toast && (
        <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} duration={3000} />
      )}
      <div className="min-h-screen" style={{ background: HOME_PAGE_BACKGROUND, fontFamily: 'Comfortaa, sans-serif' }}>
        <div style={{ maxWidth: 720, margin: '0 auto', padding: '24px 16px' }}>

          {/* Back Link */}
          <Link
            to="/village"
            className="inline-flex items-center gap-1 text-sm hover:underline"
            style={{ color: COLORS.textMuted, marginBottom: 16, display: 'inline-flex' }}
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            Back to Home
          </Link>

          {/* ===== MAIN CARD ===== */}
          <div style={{ ...PROFILE_CARD, overflow: 'hidden' }}>

            {/* Hero — facelift: the keepsake band. Flat deep green
                with the summary band's soft circles (mint at 0.25,
                coral at 0.35) and its pear disc bleeding off the
                bottom edge; the role rides as a mint eyebrow OVER
                the name — the keepsake sets its eyebrow over its
                title — and the trust facts become its tally chips. */}
            <div style={{
              position: 'relative', overflow: 'hidden',
              background: '#1E6B4E',
              padding: '26px 24px 22px',
            }}>
              <div aria-hidden="true" style={{ position: 'absolute', width: 150, height: 150, borderRadius: '50%', background: '#8BD7C7', opacity: 0.25, top: -84, right: -40 }} />
              <div aria-hidden="true" style={{ position: 'absolute', width: 84, height: 84, borderRadius: '50%', background: '#F8C3B3', opacity: 0.35, bottom: -46, right: 84 }} />
              <div aria-hidden="true" style={{ position: 'absolute', right: 18, bottom: -14 }}>
                <PearDisc size={44} />
              </div>
              <div style={{ position: 'relative', display: 'flex', gap: 16, alignItems: 'flex-start' }}>
                {/* Avatar */}
                <div style={{
                  width: 72, height: 72, borderRadius: '50%', background: '#fff',
                  border: '3px solid #fff', boxShadow: '0 6px 18px rgba(20, 60, 44, 0.35)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  flexShrink: 0, overflow: 'hidden',
                }}>
                  {(member.avatar_url || member.photo_url) ? (
                    <button
                      type="button"
                      onClick={() => setAvatarViewer(0)}
                      aria-label={`View ${member.first_name}'s photo full size`}
                      style={{ display: 'block', width: '100%', height: '100%', padding: 0, border: 'none', background: 'none', cursor: 'zoom-in' }}
                    >
                      <img src={member.avatar_url || member.photo_url} alt={member.first_name} style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                    </button>
                  ) : (
                    <div style={{ width: '100%', height: '100%', background: COLORS.mint, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <span style={{ fontSize: 28, fontWeight: 700, color: COLORS.primary }}>{(member.first_name || '?').charAt(0)}</span>
                    </div>
                  )}
                </div>

                {/* Name + meta — profile pilot order (Bambino, per
                    the UX inspo report): photo → name → neighborhood
                    → ONE trust line → invited by → rate → chips. (The
                    pilot put the bio last on the page; the 2026-12-03
                    reorder moved it up into the main card, second
                    after availability.) */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  {/* The role as the band's mint eyebrow, over the name. */}
                  <p style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: 2.2, textTransform: 'uppercase', color: '#8BD7C7', margin: '2px 0 4px', fontFamily: 'Comfortaa, sans-serif' }}>
                    {isCaregiver ? 'Caregiver' : member.role === 'both' ? 'Parent & Caregiver' : 'Parent'}
                  </p>
                  <h1 style={{ margin: 0, fontSize: 24, fontWeight: 700, color: '#fff', fontFamily: 'Comfortaa, sans-serif' }}>
                    {(() => {
                      const displayFirst = (member.preferred_name || '').trim() || member.first_name;
                      const isParentOnly = member.role === 'parent' || member.role === 'family';
                      const hasChildren = member.kids && member.kids.length > 0;
                      if (isParentOnly && hasChildren) return `${displayFirst}'s Family`;
                      const lastInitial = member.last_name ? `${member.last_name[0]}.` : '';
                      const lastNameDisplay = member.privacy_show_full_name ? (member.last_name || '') : lastInitial;
                      return `${displayFirst} ${lastNameDisplay}`.trim();
                    })()}
                  </h1>
                  {/* The record name stays visible when a "goes by"
                      name headlines the profile — the family who
                      referred her knows both. */}
                  {(member.preferred_name || '').trim() && member.preferred_name!.trim() !== member.first_name && (
                    <p style={{ fontSize: 12, color: 'rgba(255, 255, 255, 0.78)', margin: '2px 0 0', fontFamily: 'Inter, sans-serif' }}>
                      {member.first_name}{member.last_name ? ` ${member.last_name[0]}.` : ''} · goes by {member.preferred_name!.trim()}
                    </p>
                  )}
                  {member.timeline === 'asap' && (
                    <div style={{ marginTop: 6 }}>
                      <span style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 10px', borderRadius: 20, background: '#F8C3B3', color: '#17573F', fontFamily: 'Comfortaa, sans-serif' }}>ASAP</span>
                    </div>
                  )}
                  {/* Neighborhood line — gated by the member's own
                      privacy_show_location flag (the preview fetch now
                      selects it, so the stranger view can render the
                      line Breada approved 2026-11-30). Neighborhood
                      text ONLY: the old `|| member.zip_code` fallback
                      could render a raw 5-digit ZIP, which is more
                      precise than the approved neighborhood/city
                      line — removed (technical pass 2026-11-30). */}
                  {member.privacy_show_location && (member.neighborhood || '').trim() && (
                    <p style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12.5, color: 'rgba(255, 255, 255, 0.88)', margin: '6px 0 0', fontFamily: 'Inter, sans-serif' }}>
                      <MapPin style={{ width: 13, height: 13, color: '#8BD7C7' }} />
                      {member.neighborhood}
                    </p>
                  )}
                  {/* ONE trust line: counts, plainly — endorsements
                      and completed care sessions. No average: a
                      single endorsement used to render as a "5.0
                      avg", which dressed one data point up as a
                      rating. */}
                  {(endorsementCount > 0 || completedSessions > 0) && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                      {endorsementCount > 0 && (
                        <span style={TALLY_CHIP}>{endorsementCount} endorsement{endorsementCount !== 1 ? 's' : ''}</span>
                      )}
                      {completedSessions > 0 && (
                        <span style={TALLY_CHIP}>{completedSessions} care session{completedSessions !== 1 ? 's' : ''} completed</span>
                      )}
                    </div>
                  )}
                  {referredBy && referredBy.count > 0 && (
                    <p style={{ fontSize: 12.5, color: 'rgba(255, 255, 255, 0.78)', margin: '6px 0 0', fontFamily: 'Inter, sans-serif' }}>
                      {referredBy.name
                        ? `Referred by ${referredBy.name}`
                        : referredBy.label
                          ? `Referred by ${referredBy.label}`
                          : `Referred by ${referredBy.count} ${referredBy.count !== 1 ? 'families' : 'family'}`}
                    </p>
                  )}
                  {/* Two-way referrals (2026-12-09): the family's
                      own vouch, in the words the RPC hands out —
                      the referrer's choice already applied, so a
                      private vouch renders nothing here. */}
                  {familyStandingLabel && (
                    <p style={{ fontSize: 12.5, color: 'rgba(255, 255, 255, 0.78)', margin: '6px 0 0', fontFamily: 'Inter, sans-serif' }}>
                      {familyStandingLabel}
                    </p>
                  )}
                  {/* Batch 2: the viewer's own history with this
                      member — the strongest trust fact on the page,
                      and only ever shown to the person it belongs
                      to (the RPC scopes it to the caller). */}
                  {trustCtx && trustCtx.sessions_together > 0 && (
                    <div style={{ marginTop: 8 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 12px', borderRadius: 50, background: '#8BD7C7', fontSize: 11.5, fontWeight: 700, color: '#17573F', fontFamily: 'Comfortaa, sans-serif' }}>
                        <svg style={{ width: 14, height: 14, color: '#17573F' }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                        </svg>
                        {trustCtx.viewer_seat === 'family'
                          ? `You've booked ${(member.preferred_name || '').trim() || member.first_name} · ${trustCtx.sessions_together} care session${trustCtx.sessions_together !== 1 ? 's' : ''}`
                          : trustCtx.viewer_seat === 'caregiver'
                            ? `You've cared for this family · ${trustCtx.sessions_together} care session${trustCtx.sessions_together !== 1 ? 's' : ''}`
                            : `${trustCtx.sessions_together} care session${trustCtx.sessions_together !== 1 ? 's' : ''} together`}
                      </span>
                    </div>
                  )}
                  {isCaregiver && member.cg_rate != null && (
                    <p style={{ fontSize: 16, fontWeight: 700, color: '#fff', margin: '8px 0 0', fontFamily: 'Comfortaa, sans-serif' }}>
                      ${member.cg_rate}/hr{rateBasisSuffix(member.cg_rate_basis_children)
                        ? <span style={{ fontSize: 13.5, fontWeight: 600, color: 'rgba(255, 255, 255, 0.85)' }}>{rateBasisSuffix(member.cg_rate_basis_children)}</span>
                        : null}
                    </p>
                  )}
                  {/* Round 6 (fix 3): the session-rating aggregate
                      that used to render here is RETIRED — a public
                      star score is a review system, and Opeari runs
                      on endorsements, not reviews. The display path
                      and the RPC's execute grant are both gone;
                      stored reflections are untouched. */}
                  {/* No verification badge: Opeari does not run
                      background checks or verify identities. */}
                  {isConnected && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, padding: '5px 12px', borderRadius: 50, background: '#8BD7C7' }}>
                        <svg style={{ width: 14, height: 14, color: '#17573F' }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                        </svg>
                        <span style={{ fontSize: 11.5, fontWeight: 700, color: '#17573F', fontFamily: 'Comfortaa, sans-serif' }}>
                          Connected{connectedSince ? ` since ${connectedSince.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}` : ''}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Content */}
            <div style={{ padding: '20px 24px 24px' }}>

              {/* Availability — FIRST for caregivers (reorder,
                  2026-12-03, Breada's mom-lens call: a parent
                  deciding on a sitter asks "can she do the days I
                  need?" before anything else). ONE visual system
                  (availability display fix, 2026-12-03, Breada:
                  the bubbles are "cute and Opeari" and stay; a
                  text schedule beside them was the confusion):
                  the day bubbles carry the days, and each
                  available day's hours ride directly under its
                  bubble as a micro-label from availabilityDetailOf
                  — no summary sentence, no second schedule
                  statement anywhere on the page. The flexible flag
                  rides as a soft pill beside the heading. This
                  section is still the ONE place the overlap with
                  the viewer's schedule is stated. (Geometry fix,
                  2026-12-03: the columns flex within a 384px cap
                  instead of fixed 48px, so the Sunday column no
                  longer clips at phone widths; at full width the
                  row renders exactly as before.) A parent's
                  availability is never rendered on their public
                  profile, and a caregiver with nothing stored
                  gets no section — no empty circles claiming a
                  schedule she never set. */}
              {isCaregiver && (memberDays.length > 0 || Object.keys(availDetail.byDay).length > 0 || availDetail.flexible || dueLine) && (
                <div style={{ marginBottom: 20 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.primary }}>Availability</div>
                    {availDetail.flexible && (
                      <span style={{ fontSize: 10.5, fontWeight: 600, color: COLORS.primary, background: `${COLORS.mintDark}40`, padding: '2px 8px', borderRadius: 999, lineHeight: 1.5 }}>Flexible</span>
                    )}
                  </div>
                  {memberDays.length > 0 && (
                    <>
                      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-start', width: '100%', maxWidth: 384 }}>
                        {DAY_MAP.map((day) => {
                          const theyAvailable = memberDays.includes(day.key);
                          const youAvailable = viewerDays.includes(day.key);
                          const isOverlap = theyAvailable && youAvailable;
                          const theyOnly = theyAvailable && !youAvailable;
                          return (
                            <div key={day.key} style={{ flex: '1 1 0', minWidth: 0, textAlign: 'center' }}>
                              <div
                                style={{
                                  width: 40, height: 40, borderRadius: '50%', margin: '0 auto 4px',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                                  fontSize: 12, fontWeight: 600,
                                  background: isOverlap ? COLORS.primary : theyOnly ? `${COLORS.mintDark}40` : '#f5f5f5',
                                  color: isOverlap ? '#fff' : theyOnly ? COLORS.primary : '#ccc',
                                  border: theyOnly ? `2px dashed ${COLORS.mintDark}` : 'none',
                                }}
                                aria-label={`${day.full}${isOverlap ? ' - both available' : theyOnly ? ' - they are available' : ''}${theyAvailable && availDetail.byDayAria[day.key] ? ` - available ${availDetail.byDayAria[day.key]}` : ''}`}
                              >
                                {day.label}
                              </div>
                              <div style={{ fontSize: 9, color: COLORS.textMuted }}>{day.full}</div>
                              {theyAvailable && availDetail.byDay[day.key] && (
                                <div style={{ fontSize: 9, fontWeight: 600, color: COLORS.primary, marginTop: 1, whiteSpace: 'nowrap' }}>{availDetail.byDay[day.key]}</div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                      <div style={{ display: 'flex', gap: 12, marginTop: 8, fontSize: 10, color: COLORS.textMuted }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <div style={{ width: 10, height: 10, borderRadius: '50%', background: COLORS.primary }} />
                          Both available
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <div style={{ width: 10, height: 10, borderRadius: '50%', background: `${COLORS.mintDark}40`, border: `1.5px dashed ${COLORS.mintDark}` }} />
                          They're available
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          <div style={{ width: 10, height: 10, borderRadius: '50%', background: '#f5f5f5' }} />
                          Neither
                        </div>
                      </div>
                      {viewerDays.length > 0 && (
                        <p style={{ fontSize: 13, color: overlapDays.length > 0 ? COLORS.primary : COLORS.textMuted, fontWeight: overlapDays.length > 0 ? 600 : 400, margin: '10px 0 0' }}>
                          {overlapDays.length > 0
                            ? `${overlapDays.length} day${overlapDays.length !== 1 ? 's' : ''} of overlap with your schedule`
                            : 'No schedule overlap — but schedules can change!'}
                        </p>
                      )}
                    </>
                  )}
                  {/* Profile offerings (2026-12-05): the due-date
                      window line — doula/overnight availability,
                      stated in the Availability section's one
                      place. Renders only when a doula/overnight
                      offering displays (an endorsement names it)
                      and the caretaker set a window. */}
                  {dueLine && (
                    <p style={{ fontSize: 13, color: COLORS.primary, fontWeight: 600, margin: memberDays.length > 0 ? '10px 0 0' : '2px 0 0', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Moon style={{ width: 13, height: 13 }} />
                      {dueLine}
                    </p>
                  )}
                </div>
              )}

              {/* Structured chips — languages and transportation as
                  scannable facts under the availability block. The
                  bio follows in its own About section, second in
                  the decision order. Experience used to ride here
                  as a chip too; it lives in the Experience card
                  now, so the years live in exactly one place. */}
              {((member.languages && member.languages.length > 0) || transportLabel) && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 16 }}>
                  {(member.languages || []).map((lang: string) => (
                    <span key={lang} style={TALLY_CHIP}>
                      <Globe style={{ width: 13, height: 13 }} />
                      Speaks {lang.charAt(0).toUpperCase() + lang.slice(1).toLowerCase()}
                    </span>
                  ))}
                  {transportLabel && (
                    <span style={TALLY_CHIP}>
                      <Car style={{ width: 13, height: 13 }} />
                      {transportLabel}
                    </span>
                  )}
                </div>
              )}

              {/* Reorder (2026-12-03): the mutual-connections line
                  and the stats row used to sit here, ahead of every
                  decision fact on the page. They now close the page
                  as the last card — connections and mutuals are the
                  trust garnish, not the headline — and the stats
                  row's "Days Overlap" tile is gone entirely: the
                  Availability section states the overlap in its one
                  place. */}

              {/* Bio — dedicated About section, SECOND in the
                  decision order (reorder, 2026-12-03): right after
                  availability, a parent wants her own words. The
                  pilot order put the caregiver bio last on the
                  page; Breada's mom-lens walk reversed that — the
                  bio renders here, up top, and the old
                  bottom-of-page About card is gone. */}
              {member.bio && (
                <div style={{ ...PROFILE_CARD_INNER, padding: 24, marginBottom: 16 }}>
                  <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, marginBottom: 8 }}>About</h3>
                  <p style={{
                    fontSize: 14, color: '#2d3a35', lineHeight: 1.6, margin: 0,
                    fontFamily: 'Comfortaa, cursive',
                    ...(!isConnected ? {
                      display: '-webkit-box',
                      WebkitLineClamp: 3,
                      WebkitBoxOrient: 'vertical' as any,
                      overflow: 'hidden',
                    } : {}),
                  }}>
                    {member.bio.startsWith('Looking for:')
                      ? `Looking for ${humanizeCareType(member.bio.replace('Looking for: ', '').trim())}`
                      : member.bio}
                  </p>
                </div>
              )}

              {/* Care History — connected only, real data (build #22) */}
              {isConnected && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderRadius: 18, background: PEACH_WASH, border: '1px solid #F8C3B3', marginBottom: 20 }}>
                  <div>
                    <p style={{ fontSize: 13, fontWeight: 700, color: COLORS.primary, margin: 0 }}>Care History</p>
                    {sharedCare === null ? (
                      <p style={{ fontSize: 11, color: COLORS.textMuted, margin: '4px 0 0' }}>Loading…</p>
                    ) : sharedCare.count === 0 ? (
                      <p style={{ fontSize: 11, color: COLORS.textMuted, margin: '4px 0 0' }}>
                        When care with {member.first_name} is confirmed, it will be saved here with its summary.
                      </p>
                    ) : (
                      <p style={{ fontSize: 11, color: COLORS.textMuted, margin: '4px 0 0' }}>
                        {sharedCare.count} {sharedCare.count === 1 ? 'booking' : 'bookings'} together
                        {sharedCare.latest?.sit_date ? ` · most recent ${new Date(`${String(sharedCare.latest.sit_date).slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}
                        {sharedCare.latest?.children_names ? ` · ${sharedCare.latest.children_names}` : ''}
                      </p>
                    )}
                  </div>
                  {sharedCare && sharedCare.latest ? (
                    <Link
                      to={`/sits/${sharedCare.latest.id}`}
                      style={{ flexShrink: 0, fontSize: 12, fontWeight: 700, color: COLORS.primary, textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif' }}
                    >
                      View
                    </Link>
                  ) : (
                    <EmptyPear src="/opeari-happy.webp" width={48} />
                  )}
                </div>
              )}

              {/* Why You Match — parent profiles only. On a
                  caregiver profile the one surviving signal (a
                  shared language) already reads in the chips row
                  above, and Breada's walk named these chips as
                  clutter ahead of the decision facts — so the
                  section does not render for caregivers. */}
              {signals.length > 0 && !isCaregiver && (
                <div style={{ marginBottom: 20 }}>
                  <div style={{ fontSize: 13, fontWeight: 700, color: COLORS.primary, marginBottom: 8 }}>Why You Might Be a Good Fit</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {signals.map((signal: any, i: number) => (
                      <span key={i} style={TALLY_CHIP}>
                        {signal.label}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Care Needs — only for connected parent profiles */}
              {isConnected && member.role !== 'caregiver' && careNeeds.length > 0 && (
                <div style={{ ...PROFILE_CARD_INNER, padding: 24, marginBottom: 16 }}>
                  <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, marginBottom: 12 }}>Care Needs</h3>
                  {careNeeds.map((need: any) => (
                    <div key={need.id} style={{ padding: '12px 14px', borderRadius: 10, background: '#fffaf5', marginBottom: 8 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 14, color: '#2d3a35', fontFamily: 'Comfortaa, cursive' }}>
                            {need.name || (need.care_type ? careTypeLabel(need.care_type) : 'Care Need')}
                          </div>
                          <div style={{ fontSize: 12, color: '#546E5C', marginTop: 4, fontFamily: 'Inter, sans-serif' }}>
                            {describeNeedSchedule(need)}
                          </div>
                          {childrenDisplay(need) && (
                            <div style={{ fontSize: 12, color: '#6b7f76', marginTop: 4, fontFamily: 'Inter, sans-serif' }}>
                              Children: {childrenDisplay(need)}
                            </div>
                          )}
                        </div>
                        <span style={{
                          padding: '3px 10px', borderRadius: 12,
                          background: need.is_active ? '#d8f5e5' : '#f0f0f0',
                          fontSize: 11, fontWeight: 600, fontFamily: 'Comfortaa, cursive',
                          color: need.is_active ? '#1E6B4E' : '#6b7f76',
                        }}>
                          {need.status === 'open' ? 'Active' : (need.status || 'Active')}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* The old Schedule Overlap section and its summary
                  line used to close this card; both are gone —
                  the Availability section at the top of the card
                  carries those facts now, in their one place. */}

            </div>
          </div>

          {/* Services Offered / Looking For — SEPARATE card.
              Profile offerings (2026-12-05): the card also hosts
              the "Care I offer" row, so its render condition
              extends to a caregiver whose endorsed offerings exist
              even when she listed no care_types. */}
          {((member.care_types && member.care_types.length > 0) || (isCaregiver && cgOfferings.length > 0) || hasCgPrefs || (isCaregiver && cgSpecialties.length > 0)) && (
            <div style={{ ...PROFILE_CARD, padding: 24, marginTop: 16 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, marginBottom: 12 }}>
                {isCaregiver ? 'Services Offered' : 'Looking For'}
              </h3>
              {member.care_types && member.care_types.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {member.care_types.map((ct: string, i: number) => (
                    <span key={i} style={{
                      ...TALLY_CHIP,
                      background: isCaregiver ? '#FFF3EC' : TALLY_WASH,
                      border: isCaregiver ? '1px solid #F8C3B3' : '1px solid rgba(139, 215, 199, 0.55)',
                    }}>
                      {careTypeLabel(ct)}
                    </span>
                  ))}
                </div>
              )}
              {/* Care I offer (2026-12-05): the endorsed offerings.
                  Every chip here is backed by a visible
                  endorsement naming that kind of care
                  (endorsements.services, gated in
                  get_caregiver_profile_facts) — the same proof
                  rule as certifications. Her own stated interests
                  never render here. No rate rides on these chips:
                  there is no per-offering rate field, and no
                  platform-set price is ever shown. */}
              {isCaregiver && cgOfferings.length > 0 && (
                <div style={{ marginTop: member.care_types && member.care_types.length > 0 ? 18 : 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: COLORS.primary, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 8 }}>
                    {s.profileOfferings.heading}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {cgOfferings.map((o: string) => (
                      <span key={o} style={{
                        ...TALLY_CHIP,
                        background: '#FFF3EC',
                        border: '1px solid #F8C3B3',
                      }}>
                        {offeringLabel(o, s)}
                      </span>
                    ))}
                  </div>
                </div>
              )}
              {/* Preference intake (2026-12-08): her stated
                  preferences live in this same card, with services
                  + rate — the Dec 3 display order (availability,
                  bio, services + rate, endorsements,
                  certifications, connections) is unchanged; no
                  new card joins it. Every line renders only what
                  she actually set. Her prefer-not-to-take-on text
                  never reaches this page (the RPC does not serve
                  it). */}
              {hasCgPrefs && (
                <div style={{ marginTop: 18, borderTop: '1px solid #EEF3F0', paddingTop: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
                  {cgArrangements.length > 0 && (
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 700, color: COLORS.primary, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 8 }}>
                        Open to
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {cgArrangements.map((a: string) => (
                          <span key={a} style={{
                            ...TALLY_CHIP,
                            background: TALLY_WASH,
                            border: '1px solid rgba(139, 215, 199, 0.55)',
                          }}>
                            {arrangementLabel(a)}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {(cgCities.length > 0 || member.cg_max_travel_miles != null) && (
                    <div style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.55, fontFamily: 'Inter, sans-serif' }}>
                      {cgCities.length > 0 && (
                        <span><strong style={{ color: COLORS.primary }}>Works in:</strong> {cgCities.join(', ')}</span>
                      )}
                      {cgCities.length > 0 && member.cg_max_travel_miles != null && <span> · </span>}
                      {member.cg_max_travel_miles != null && (
                        <span><strong style={{ color: COLORS.primary }}>Travels up to:</strong> {member.cg_max_travel_miles} miles from home</span>
                      )}
                    </div>
                  )}
                  {cgTierRates.length > 1 && (
                    <div style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.55, fontFamily: 'Inter, sans-serif' }}>
                      <strong style={{ color: COLORS.primary }}>Rates:</strong>{' '}
                      {cgTierRates.map(r => `$${r.rate}/hr · ${r.label}`).join('  ·  ')}
                    </div>
                  )}
                  {member.cg_ideal_family && (
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 700, color: COLORS.primary, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6 }}>
                        My ideal family
                      </div>
                      <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, fontFamily: 'Inter, sans-serif', margin: 0 }}>
                        {member.cg_ideal_family}
                      </p>
                    </div>
                  )}
                </div>
              )}
              {/* Specialties (2026-12-08): her stated experience.
                  Unlike the endorsed kinds above and the
                  proof-gated certifications below, these chips
                  are experience claims shown exactly as she
                  states them — canonical picks under their list
                  labels, "Other" entries in her own words
                  (specialtyDisplayLabel resolves both). No rate
                  rides on these chips either. */}
              {isCaregiver && cgSpecialties.length > 0 && (
                <div style={{ marginTop: (member.care_types && member.care_types.length > 0) || cgOfferings.length > 0 ? 18 : 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: COLORS.primary, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 8 }}>
                    Specialties
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {cgSpecialties.map((value: string) => (
                      <span key={value} style={{
                        ...TALLY_CHIP,
                        background: '#FFF3EC',
                        border: '1px solid #F8C3B3',
                      }}>
                        {specialtyDisplayLabel(value)}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* CTA card */}
          <div style={{ ...PROFILE_CARD, padding: '20px 24px', marginTop: 16 }}>

            {/* CTA buttons */}
            <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
              {connectionStatus === 'pending' ? (
                <>
                  {incomingRequest ? (
                    <>
                      <button
                        onClick={handleAccept}
                        disabled={connecting}
                        style={{
                          flex: 1, padding: '13px 0', borderRadius: 50, border: 'none', cursor: 'pointer',
                          background: COLORS.primary, color: '#fff', fontSize: 14, fontWeight: 700,
                          fontFamily: 'Comfortaa, sans-serif', opacity: connecting ? 0.5 : 1,
                          boxShadow: PRIMARY_SHADOW,
                        }}
                      >
                        {connecting ? '...' : 'Welcome In'}
                      </button>
                      <button
                        onClick={handleDecline}
                        disabled={connecting}
                        style={{
                          flex: 1, padding: '13px 0', borderRadius: 14, cursor: 'pointer',
                          fontFamily: 'Comfortaa, sans-serif', background: 'transparent',
                          color: COLORS.textMuted, border: '1.5px solid #e5e7eb',
                          fontSize: 14, fontWeight: 600, opacity: connecting ? 0.5 : 1,
                        }}
                      >
                        Skip
                      </button>
                    </>
                  ) : (
                    <div style={{ flex: 1, padding: '13px 0', borderRadius: 50, background: TALLY_WASH, textAlign: 'center' }}>
                      <span style={{ fontWeight: 600, color: COLORS.primary, fontSize: 14 }}>Connection request sent</span>
                    </div>
                  )}
                </>
              ) : isConnected ? (
                <>
                  {viewer?.member?.id !== member.id && (
                  <Link
                    to={`/messages?to=${member.id}`}
                    style={{
                      flex: 1, padding: '13px 0', borderRadius: 50, border: 'none',
                      textDecoration: 'none', textAlign: 'center',
                      background: COLORS.primary, color: '#fff', fontSize: 14, fontWeight: 700,
                      fontFamily: 'Comfortaa, sans-serif', boxShadow: PRIMARY_SHADOW,
                    }}
                  >
                    Message {member.first_name}
                  </Link>
                  )}
                  {!hasEndorsed && (
                    <button
                      onClick={() => setShowEndorseForm(!showEndorseForm)}
                      style={{
                        flex: 1, padding: '13px 0', borderRadius: 50,
                        fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer',
                        background: isCaregiver ? COLORS.coral : TALLY_WASH,
                        color: '#17573F',
                        border: isCaregiver ? 'none' : '1.5px solid #8BD7C7',
                        boxShadow: isCaregiver ? '0 4px 12px rgba(30, 107, 78, 0.14)' : 'none',
                        fontSize: 14, fontWeight: 700,
                      }}
                    >
                      Endorse {member.first_name}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    onClick={handleConnect}
                    disabled={connecting || !user}
                    style={{
                      flex: 1, padding: '13px 0', borderRadius: 50, border: 'none',
                      cursor: connecting ? 'wait' : 'pointer',
                      background: COLORS.primary, color: '#fff', fontSize: 14, fontWeight: 700,
                      fontFamily: 'Comfortaa, sans-serif', opacity: connecting ? 0.5 : 1,
                      boxShadow: PRIMARY_SHADOW,
                    }}
                  >
                    {connecting ? 'Sending...' : 'Request to Chat'}
                  </button>
                  <button
                    disabled
                    style={{
                      flex: 1, padding: '13px 0', borderRadius: 50, cursor: 'default',
                      fontFamily: 'Comfortaa, sans-serif', background: TALLY_WASH,
                      color: COLORS.primary, border: '1.5px solid #8BD7C7',
                      fontSize: 14, fontWeight: 600,
                    }}
                  >
                    View Profile
                  </button>
                </>
              )}
            </div>

            {/* Endorse / Edit — consolidated into CTA row above */}

            {/* Send a care request — parent viewing a connected caregiver.
                Sends for one of the parent's EXISTING open needs (never
                creates a new one); the same 'care_need' notification the
                Plan form sends. No needs yet → the plan form. */}
            {isConnected && (member.role === 'caregiver' || member.role === 'both') && user && user.id !== member.id
              && viewer?.member && viewer.member.role !== 'caregiver' && myOpenNeeds !== null && (
                <div style={{ marginTop: 12 }}>
                  {myOpenNeeds.length === 0 ? (
                    <button
                      onClick={() => navigate('/plan')}
                      style={{
                        width: '100%', padding: '13px 0', borderRadius: 50, cursor: 'pointer',
                        fontFamily: 'Comfortaa, sans-serif', background: TALLY_WASH,
                        color: COLORS.primary, border: '1.5px solid #8BD7C7',
                        fontSize: 14, fontWeight: 700,
                      }}
                    >
                      Send a care request
                    </button>
                  ) : myOpenNeeds.length === 1 ? (
                    confirmNeedId === myOpenNeeds[0].id ? (
                      <div style={{ display: 'flex', gap: 8 }}>
                        <button
                          onClick={() => handleSendCareRequest(myOpenNeeds[0])}
                          disabled={sendingNeedId === myOpenNeeds[0].id}
                          style={{
                            flex: 1, padding: '13px 0', borderRadius: 50, border: 'none', cursor: 'pointer',
                            background: COLORS.primary, color: '#fff', fontSize: 13.5, fontWeight: 700,
                            fontFamily: 'Comfortaa, sans-serif', opacity: sendingNeedId ? 0.6 : 1,
                            boxShadow: PRIMARY_SHADOW,
                          }}
                        >
                          {sendingNeedId ? 'Sending…' : `Send for ${describeNeedSchedule(myOpenNeeds[0])}`}
                        </button>
                        <button
                          onClick={() => setConfirmNeedId(null)}
                          style={{
                            padding: '13px 16px', borderRadius: 14, cursor: 'pointer',
                            fontFamily: 'Comfortaa, sans-serif', background: 'transparent',
                            color: COLORS.textMuted, border: '1.5px solid #e5e7eb', fontSize: 13.5, fontWeight: 600,
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : sentNeedIds.has(myOpenNeeds[0].id) ? (
                      <div style={{ padding: '13px 0', borderRadius: 50, background: TALLY_WASH, textAlign: 'center' }}>
                        <span style={{ fontWeight: 600, color: COLORS.primary, fontSize: 13.5 }}>
                          Request sent for {describeNeedSchedule(myOpenNeeds[0])}
                        </span>
                      </div>
                    ) : (
                      <button
                        onClick={() => setConfirmNeedId(myOpenNeeds[0].id)}
                        style={{
                          width: '100%', padding: '13px 0', borderRadius: 50, cursor: 'pointer',
                          fontFamily: 'Comfortaa, sans-serif', background: TALLY_WASH,
                          color: COLORS.primary, border: '1.5px solid #8BD7C7',
                          fontSize: 14, fontWeight: 700,
                        }}
                      >
                        Send a care request
                      </button>
                    )
                  ) : (
                    <>
                      <button
                        onClick={() => setShowNeedPicker(!showNeedPicker)}
                        aria-expanded={showNeedPicker}
                        style={{
                          width: '100%', padding: '13px 0', borderRadius: 50, cursor: 'pointer',
                          fontFamily: 'Comfortaa, sans-serif', background: TALLY_WASH,
                          color: COLORS.primary, border: '1.5px solid #8BD7C7',
                          fontSize: 14, fontWeight: 700,
                        }}
                      >
                        Send a care request
                      </button>
                      {showNeedPicker && (
                        <div style={{ marginTop: 8, border: `1.5px solid ${COLORS.mintDark}50`, borderRadius: 14, overflow: 'hidden' }}>
                          {myOpenNeeds.map((need: any, i: number) => (
                            <div
                              key={need.id}
                              style={{
                                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                                padding: '12px 14px', background: '#fff',
                                borderTop: i === 0 ? 'none' : '1px solid #E8F5F0',
                                fontFamily: 'Inter, sans-serif',
                              }}
                            >
                              <span style={{ fontSize: 13.5, fontWeight: 600, color: '#2F3E34' }}>
                                {describeNeedSchedule(need)}
                              </span>
                              {sentNeedIds.has(need.id) ? (
                                <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.primary, whiteSpace: 'nowrap' }}>Request sent</span>
                              ) : (
                                <button
                                  onClick={() => handleSendCareRequest(need)}
                                  disabled={sendingNeedId === need.id}
                                  style={{
                                    padding: '8px 16px', borderRadius: 50, border: 'none', cursor: 'pointer',
                                    background: COLORS.primary, color: '#fff', fontSize: 12, fontWeight: 700,
                                    fontFamily: 'Comfortaa, sans-serif', whiteSpace: 'nowrap', opacity: sendingNeedId ? 0.6 : 1,
                                  }}
                                >
                                  {sendingNeedId === need.id ? 'Sending…' : 'Send request'}
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                  <SafetySendGate block={safetyBlock} isOwner />
                </div>
              )}

            {/* Privacy note */}
            {!isConnected && !user && (
              <p style={{ fontSize: 11, color: COLORS.textMuted, textAlign: 'center', marginTop: 12, opacity: 0.7 }}>
                <Link to="/login" style={{ color: COLORS.coral, fontWeight: 600, textDecoration: 'none' }}>Log in</Link> to connect
              </p>
            )}
            {!isConnected && user && user.id !== member.id && (
              <div style={{ marginTop: 16, padding: '14px 16px', borderRadius: 18, background: '#FFF3EC', border: '1px solid #F8C3B3', display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <svg style={{ width: 18, height: 18, color: COLORS.coral, flexShrink: 0, marginTop: 1 }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
                </svg>
                <p style={{ fontSize: 12, color: COLORS.textMuted, lineHeight: 1.4 }}>
                  <strong style={{ color: COLORS.primary }}>Connect to unlock full profile:</strong> Detailed schedule, contact info, preferences, and more are shared once you connect.
                </p>
              </div>
            )}
          </div>

          {/* Endorsements from Village */}
          {endorsements.length > 0 && (
            <div style={{ ...PROFILE_CARD, padding: 24, marginTop: 16 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, marginBottom: 16 }}>What Others Say</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {endorsements.map((e: any) => {
                  const author = Array.isArray(e.author) ? e.author[0] : e.author;
                  // Attribution (2026-12-07, Referral System Phase 1):
                  // a referral endorsement renders under the label the
                  // family chose on the form — endorser_name is the
                  // name the form captured. Initials and the anonymous
                  // label carry no avatar (an avatar would identify
                  // her). In-app endorsements carry no attribution and
                  // render exactly as before; a member referrer's
                  // first_name_initial card is likewise unchanged.
                  const rawName = typeof e.endorser_name === 'string' ? e.endorser_name.trim() : '';
                  const nameParts = rawName.split(/\s+/).filter(Boolean);
                  const firstInitialForm = nameParts.length
                    ? `${nameParts[0]}${nameParts.length > 1 ? ` ${nameParts[1].charAt(0)}.` : ''}`
                    : '';
                  const initialsForm = nameParts.length
                    ? nameParts.map((p: string) => `${p.charAt(0).toUpperCase()}.`).join(' ')
                    : '';
                  let authorName = author ? `${author.first_name} ${(author.last_name || '').charAt(0)}.` : 'Member';
                  let authorAvatarUrl: string | null | undefined = author?.avatar_url;
                  if (e.attribution_choice === 'initials' && initialsForm) {
                    authorName = initialsForm;
                    authorAvatarUrl = null;
                  } else if (e.attribution_choice === 'anonymous') {
                    authorName = 'A local family';
                    authorAvatarUrl = null;
                  } else if (e.attribution_choice === 'first_name_initial' && !author && firstInitialForm) {
                    authorName = firstInitialForm;
                  }
                  return (
                    <div key={e.id} style={{ display: 'flex', gap: 12 }}>
                      <div style={{
                        width: 32, height: 32, borderRadius: '50%', background: TALLY_WASH,
                        display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, overflow: 'hidden',
                      }}>
                        {authorAvatarUrl ? (
                          <img src={authorAvatarUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%' }} />
                        ) : (
                          <span style={{ fontSize: 12, fontWeight: 700, color: COLORS.primary }}>{authorName.charAt(0)}</span>
                        )}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                          <span style={{ fontSize: 13, fontWeight: 600, color: COLORS.primary }}>{authorName}</span>
                          {e.relationship && (
                            <span style={{ fontSize: 11, color: COLORS.textMuted }}>
                              · {Array.isArray(e.relationship) ? e.relationship.join(', ') : e.relationship}
                            </span>
                          )}
                        </div>
                        {e.text && <p style={{ fontSize: 13, color: COLORS.textMuted, lineHeight: 1.5 }}>{e.text}</p>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Endorsement Form */}
          {showEndorseForm && (
            <div style={{ ...PROFILE_CARD, padding: 24, marginTop: 16 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, marginBottom: 16 }}>
                {hasEndorsed ? 'Edit Your Endorsement' : `Endorse ${member.first_name}`}
              </h3>

              {/* Relationship multi-select */}
              <div style={{ marginBottom: 16 }}>
                <p style={{ fontSize: 13, color: COLORS.textMuted, marginBottom: 8 }}>How do you know {member.first_name}? (select all)</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {['Neighbor', 'Used as caregiver', 'Share a nanny', 'Friend', 'Community member', 'Coworker', 'Family friend'].map(rel => {
                    const isSelected = endorseRelationship.includes(rel);
                    return (
                      <button
                        key={rel}
                        type="button"
                        onClick={() => setEndorseRelationship((prev: string[]) => isSelected ? prev.filter((r: string) => r !== rel) : [...prev, rel])}
                        style={{
                          padding: '6px 14px', borderRadius: 20, fontSize: 12, fontWeight: 500, cursor: 'pointer',
                          fontFamily: 'Comfortaa, sans-serif',
                          background: isSelected ? COLORS.primary : '#fff',
                          color: isSelected ? '#fff' : COLORS.textMuted,
                          border: isSelected ? `1.5px solid ${COLORS.primary}` : '1.5px solid #e5e7eb',
                        }}
                      >
                        {rel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Profile offerings (2026-12-05): what care this
                  endorsement is FOR. Optional — an endorsement
                  that names nothing reads as childcare, the
                  historical default. What gets picked here is
                  what can display on her profile as an endorsed
                  offering; nothing displays on her own say-so. */}
              <div style={{ marginBottom: 16 }}>
                <p style={{ fontSize: 13, color: COLORS.textMuted, marginBottom: 8 }}>{s.profileOfferings.endorseCareLabel}</p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {OFFERING_VALUES.map(value => {
                    const isSelected = endorseServices.includes(value);
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setEndorseServices((prev: string[]) => isSelected ? prev.filter((v: string) => v !== value) : [...prev, value])}
                        style={{
                          padding: '6px 14px', borderRadius: 20, fontSize: 12, fontWeight: 500, cursor: 'pointer',
                          fontFamily: 'Comfortaa, sans-serif',
                          background: isSelected ? COLORS.primary : '#fff',
                          color: isSelected ? '#fff' : COLORS.textMuted,
                          border: isSelected ? `1.5px solid ${COLORS.primary}` : '1.5px solid #e5e7eb',
                        }}
                      >
                        {offeringLabel(value, s)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Text */}
              <div style={{ marginBottom: 16 }}>
                <p style={{ fontSize: 13, color: COLORS.textMuted, marginBottom: 8 }}>Your recommendation (optional)</p>
                <textarea
                  value={endorseText}
                  onChange={e => setEndorseText(e.target.value)}
                  placeholder={`What makes ${member.first_name} a great member of your village?`}
                  style={{
                    width: '100%', padding: '10px 14px', border: '1.5px solid #e5e7eb', borderRadius: 12,
                    fontSize: 13, color: COLORS.textMuted, fontFamily: 'Comfortaa, sans-serif', resize: 'none', outline: 'none',
                  }}
                  rows={3}
                  maxLength={500}
                />
                <p style={{ fontSize: 11, color: '#aaa', marginTop: 4, textAlign: 'right' }}>{endorseText.length}/500</p>
              </div>

              {/* Actions */}
              <div style={{ display: 'flex', gap: 10 }}>
                <button
                  type="button"
                  onClick={() => setShowEndorseForm(false)}
                  style={{
                    flex: 1, padding: '10px 0', borderRadius: 14, fontSize: 13, fontWeight: 500, cursor: 'pointer',
                    fontFamily: 'Comfortaa, sans-serif', background: 'transparent', color: COLORS.textMuted, border: '1.5px solid #e5e7eb',
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleEndorse}
                  disabled={endorseSaving || (!endorseText.trim() && endorseRelationship.length === 0)}
                  style={{
                    flex: 1, padding: '10px 0', borderRadius: 14, fontSize: 13, fontWeight: 700, cursor: 'pointer',
                    fontFamily: 'Comfortaa, sans-serif', background: COLORS.primary, color: '#fff', border: 'none',
                    opacity: (endorseSaving || (!endorseText.trim() && endorseRelationship.length === 0)) ? 0.5 : 1,
                  }}
                >
                  {endorseSaving ? 'Saving...' : hasEndorsed ? 'Update Endorsement' : 'Submit Endorsement'}
                </button>
              </div>
            </div>
          )}

          {/* Batch 4: her own referrals, in full — visible only to
              the caregiver herself (the RPC returns them to no one
              else). This is where the words a family wrote about
              her live; they were never emailed to her. */}
          {isSelf && referredBy?.own_referrals && referredBy.own_referrals.length > 0 && (
            <div style={{ ...PROFILE_CARD, padding: 24, marginTop: 16 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, marginBottom: 6 }}>Your referrals</h3>
              <p style={{ fontSize: 12.5, color: COLORS.textMuted, lineHeight: 1.5, margin: '0 0 16px' }}>
                What families said when they referred you. Only you and the Opeari team can see this.
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                {referredBy.own_referrals.map((r, i) => {
                  const TAG_LABELS: Record<string, string> = {
                    on_time: 'On time', great_updates: 'Great updates', followed_plan: 'Followed the care plan',
                    warm_with_kids: 'Warm with the kids', calm_under_pressure: 'Calm under pressure', left_tidy: 'Left things tidy',
                    newborn_care: 'Newborn care', feeding_support: 'Feeding support', sleep_shaping: 'Sleep shaping',
                    overnight_support: 'Overnight support', recovery_support: 'Recovery support',
                    calm_steady_presence: 'Calm, steady presence', sibling_care: 'Sibling care',
                    meal_prep_household: 'Meal prep & household help', multiples: 'Multiples', csection_recovery: 'C-section recovery',
                  };
                  const DURATION_LABELS: Record<string, string> = {
                    lt_6_months: 'Less than 6 months', '6_12_months': '6–12 months', '1_2_years': '1–2 years',
                    '2_5_years': '2–5 years', '5_plus_years': 'More than 5 years',
                  };
                  const AGE_LABELS: Record<string, string> = {
                    infant: 'Infants', toddler: 'Toddlers', preschool: 'Preschoolers', school_age: 'School-age',
                  };
                  const meta = [
                    r.duration ? (DURATION_LABELS[r.duration] || r.duration) : null,
                    ...(Array.isArray(r.children_ages) ? r.children_ages.map((a: string) => AGE_LABELS[a] || a) : []),
                  ].filter(Boolean).join(' · ');
                  return (
                    <div key={i} style={{ borderTop: i > 0 ? '1px solid #E8F5F0' : 'none', paddingTop: i > 0 ? 16 : 0 }}>
                      <p style={{ fontSize: 13, fontWeight: 600, color: COLORS.primary, margin: '0 0 2px' }}>
                        Referred by {r.referrer_name}
                      </p>
                      {meta && <p style={{ fontSize: 12, color: COLORS.textMuted, margin: '0 0 6px' }}>{meta}</p>}
                      {Array.isArray(r.strength_tags) && r.strength_tags.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                          {r.strength_tags.map((t: string) => (
                            <span key={t} style={TALLY_CHIP}>{TAG_LABELS[t] || t}</span>
                          ))}
                        </div>
                      )}
                      {r.note && <p style={{ fontSize: 13, color: COLORS.textMuted, lineHeight: 1.5, margin: 0 }}>“{r.note}”</p>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Experience — the notation pilot's card: the years
              that used to be one chip among three, promoted to a
              keepsake tally tile, with the structured facts she
              recorded (age groups she cares for, education) beside
              it. The reorder moves it out of the main card to sit
              with the Certifications card — credentials together,
              after the endorsements, below the decision facts. */}
          {hasExperienceCard && (
            <div style={{ ...PROFILE_CARD, padding: 24, marginTop: 16 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, margin: '0 0 14px' }}>Experience</h3>
              <div style={{ display: 'flex', gap: 14, alignItems: 'stretch', flexWrap: 'wrap' }}>
                {yearsDisplay?.big && (
                  <div style={{ minWidth: 96, textAlign: 'center', padding: '14px 12px', borderRadius: 16, background: TALLY_WASH, border: '1px solid rgba(139, 215, 199, 0.45)', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                    <div style={{ fontSize: 27, fontWeight: 700, color: COLORS.primary, fontFamily: 'Comfortaa, sans-serif', lineHeight: 1.1 }}>{yearsDisplay.big}</div>
                    <div style={{ fontSize: 10, color: COLORS.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600, marginTop: 4 }}>{yearsDisplay.caption}</div>
                  </div>
                )}
                <div style={{ flex: 1, minWidth: 180 }}>
                  {yearsDisplay?.text && (
                    <p style={{ fontSize: 14.5, fontWeight: 700, color: COLORS.primary, margin: '2px 0 10px', fontFamily: 'Comfortaa, sans-serif' }}>{yearsDisplay.text}</p>
                  )}
                  {ageGroupLabels.length > 0 && (
                    <div style={{ marginBottom: educationText ? 12 : 0 }}>
                      <p style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.textMuted, textTransform: 'uppercase', letterSpacing: 0.6, margin: '0 0 6px' }}>Cares for</p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {ageGroupLabels.map(label => (
                          <span key={label} style={TALLY_CHIP}>{label}</span>
                        ))}
                      </div>
                    </div>
                  )}
                  {educationText && (
                    <div>
                      <p style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.textMuted, textTransform: 'uppercase', letterSpacing: 0.6, margin: '0 0 4px' }}>Education</p>
                      <p style={{ fontSize: 13.5, color: '#2d3a35', margin: 0, fontFamily: 'Inter, sans-serif', lineHeight: 1.5 }}>{educationText}</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Certifications — only the ones with proof on file
              (reorder, 2026-12-03). certificationLabels holds the
              documented set: the data layer filtered the stated
              list to it, and each line says so in words. A stated
              certification with no document behind it appears
              nowhere on this page. The documents themselves are
              never linked or shown — they sit in a private bucket
              only their owner can open. */}
          {isCaregiver && certificationLabels.length > 0 && (
            <div style={{ ...PROFILE_CARD, padding: 24, marginTop: 16 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, marginBottom: 12 }}>Certifications</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {certificationLabels.map(label => (
                  <p key={label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, color: '#2d3a35', margin: 0, fontFamily: 'Inter, sans-serif' }}>
                    <svg style={{ width: 15, height: 15, color: COLORS.primary, flexShrink: 0 }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                    </svg>
                    {label} — {certificationProofWording(label)}
                  </p>
                ))}
              </div>
            </div>
          )}

          {/* Reimbursement paperwork (step 3, 2026-12-05): the
              doula's own checked facts about what paperwork she
              can provide a family — shown only for a caregiver
              with a doula/overnight offering, and only the facts
              she checked. Information only: nothing here says
              Opeari bills insurance or handles a reimbursement,
              and no line is added or implied beyond her checks. */}
          {isCaregiver && doulaPaperworkLabels.length > 0 && (
            <div style={{ ...PROFILE_CARD, padding: 24, marginTop: 16 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, marginBottom: 12 }}>Reimbursement paperwork</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {doulaPaperworkLabels.map(label => (
                  <p key={label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5, color: '#2d3a35', margin: 0, fontFamily: 'Inter, sans-serif' }}>
                    <svg style={{ width: 15, height: 15, color: COLORS.primary, flexShrink: 0 }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.5">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                    </svg>
                    {label}
                  </p>
                ))}
              </div>
            </div>
          )}

          {/* ===== CONNECTED-ONLY SECTIONS ===== */}
          {isConnected && (
            <>
              {/* Languages used to render as its own card here; the
                  profile pilot folds them into the structured chips
                  under the hero (same data, one place). */}

              {/* Preferences & Lifestyle */}
              {(() => {
                const prefs = [
                  { val: member.smoke_free_required, icon: Wind, label: 'Smoke-free environment' },
                  { val: member.comfortable_with_pets, icon: PawPrint, label: 'Comfortable with pets' },
                  { val: member.available_overnight, icon: Moon, label: 'Available overnight' },
                  { val: member.has_transportation, icon: Car, label: 'Has transportation' },
                  { val: member.willing_to_travel, icon: MapPin, label: 'Open to travel for care (trips with a family)' },
                ].filter(p => p.val);
                if (prefs.length === 0) return null;
                return (
                  <div style={{ ...PROFILE_CARD, padding: 24, marginTop: 16 }}>
                    <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, marginBottom: 12 }}>Preferences</h3>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {prefs.map((pref, idx) => (
                        <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 50, background: TALLY_WASH, border: '1px solid rgba(139, 215, 199, 0.45)', fontSize: 12, color: COLORS.textMuted }}>
                          <pref.icon style={{ width: 14, height: 14, color: COLORS.primary }} />
                          <span>{pref.label}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Home Details */}
              {(() => {
                const homeItems = [
                  { val: member.has_parking, label: 'Parking available' },
                  { val: member.has_yard, label: 'Has yard' },
                  { val: member.has_pool, label: 'Has pool' },
                  { val: member.has_stairs, label: 'Has stairs' },
                  { val: member.has_pets, label: member.pet_types?.length ? `Pets: ${member.pet_types.join(', ')}` : 'Has pets' },
                ].filter(p => p.val);
                const allergies = member.home_allergies?.length ? member.home_allergies : [];

                if (homeItems.length === 0 && allergies.length === 0 && !member.home_notes && !member.home_type) return null;

                return (
                  <div style={{ ...PROFILE_CARD, padding: 24, marginTop: 16 }}>
                    <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, marginBottom: 12 }}>Home Details</h3>
                    {member.home_type && (
                      <p style={{ fontSize: 13, color: COLORS.textMuted, marginBottom: 8 }}>
                        <strong style={{ color: COLORS.primary }}>Type:</strong> {member.home_type}
                      </p>
                    )}
                    {homeItems.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: allergies.length > 0 || member.home_notes ? 12 : 0 }}>
                        {homeItems.map((item, idx) => (
                          <span key={idx} style={{ padding: '5px 12px', borderRadius: 50, background: TALLY_WASH, border: '1px solid rgba(139, 215, 199, 0.45)', fontSize: 12, color: COLORS.textMuted }}>
                            {item.label}
                          </span>
                        ))}
                      </div>
                    )}
                    {allergies.length > 0 && (
                      <p style={{ fontSize: 13, color: COLORS.textMuted, marginBottom: member.home_notes ? 8 : 0 }}>
                        <strong style={{ color: COLORS.primary }}>Allergies:</strong> {allergies.join(', ')}
                        {member.home_allergy_notes && ` (${member.home_allergy_notes})`}
                      </p>
                    )}
                    {member.home_notes && (
                      <p style={{ fontSize: 13, color: COLORS.textMuted }}>{member.home_notes}</p>
                    )}
                  </div>
                );
              })()}

              {/* Children — hidden for caregivers */}
              {member.role !== 'caregiver' && (
                <div style={{ ...PROFILE_CARD, padding: 24, marginTop: 16 }}>
                  <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, marginBottom: 12 }}>Children</h3>
                  {member.kids.length > 0 ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      {member.kids.map((kid: any, kidIdx: number) => {
                        // The child's real first name — this section only
                        // renders for the member and their connections.
                        const displayName = (() => {
                          const rawName = (kid.first_name || kid.name || '').trim();
                          if (!rawName) return `Child ${kidIdx + 1}`;
                          return rawName;
                        })();
                        // Age from the birthday itself (years since the
                        // birthday, birthday-aware), falling back to the
                        // stored birth year/month when no date is on file.
                        const age = (() => {
                          const now = new Date();
                          let ageMonths: number | null = null;
                          if (kid.birthday) {
                            const dob = new Date(`${kid.birthday}T12:00:00`);
                            if (!isNaN(dob.getTime())) {
                              ageMonths = (now.getFullYear() - dob.getFullYear()) * 12 + (now.getMonth() - dob.getMonth());
                              if (now.getDate() < dob.getDate()) ageMonths -= 1;
                            }
                          } else if (kid.birth_year) {
                            ageMonths = (now.getFullYear() - kid.birth_year) * 12 + (now.getMonth() - ((kid.birth_month || 1) - 1));
                          }
                          if (ageMonths === null || ageMonths < 0) return null;
                          if (ageMonths < 12) return `${ageMonths}mo`;
                          const years = Math.floor(ageMonths / 12);
                          return years === 1 ? '1 year old' : `${years} years old`;
                        })();
                        return (
                          <div key={kid.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 18, background: TALLY_WASH, border: '1px solid rgba(139, 215, 199, 0.45)' }}>
                            <div style={{ width: 32, height: 32, borderRadius: '50%', background: COLORS.mint, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <span style={{ fontSize: 13, fontWeight: 700, color: COLORS.primary }}>{displayName.charAt(0)}</span>
                            </div>
                            <div>
                              <p style={{ fontSize: 13, fontWeight: 600, color: COLORS.primary, margin: 0 }}>{displayName}</p>
                              {age && <p style={{ fontSize: 11, color: COLORS.textMuted, margin: 0 }}>{age}</p>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p style={{ fontSize: 13, color: COLORS.textMuted, fontStyle: 'italic' }}>No children listed yet</p>
                  )}
                </div>
              )}

            </>
          )}

          {/* Social / Contact — connections and the owner only
              (socials privacy rule, 2026-11-29). This card used to
              sit inside the connected-only block, which also hid it
              from the owner viewing their own member page; the gate
              is now explicit: isConnected || isSelf. */}
          {canSeeSocials && (member.instagram_handle || member.linkedin_handle || member.facebook_handle) && (
            <div style={{ ...PROFILE_CARD, padding: 24, marginTop: 16 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: COLORS.primary, marginBottom: 12 }}>Socials</h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                {member.instagram_handle && (
                  <a href={`https://instagram.com/${member.instagram_handle}`} target="_blank" rel="noopener noreferrer" style={{ padding: '6px 14px', borderRadius: 20, background: TALLY_WASH, fontSize: 12, color: COLORS.primary, fontWeight: 500, textDecoration: 'none', border: '1px solid rgba(139, 215, 199, 0.45)' }}>
                    Instagram: @{member.instagram_handle}
                  </a>
                )}
                {member.linkedin_handle && (
                  <a href={member.linkedin_handle.startsWith('http') ? member.linkedin_handle : `https://linkedin.com/in/${member.linkedin_handle}`} target="_blank" rel="noopener noreferrer" style={{ padding: '6px 14px', borderRadius: 20, background: TALLY_WASH, fontSize: 12, color: COLORS.primary, fontWeight: 500, textDecoration: 'none', border: '1px solid rgba(139, 215, 199, 0.45)' }}>
                    LinkedIn: {member.linkedin_handle.replace(/^https?:\/\/(www\.)?linkedin\.com\/in\//i, '')}
                  </a>
                )}
                {member.facebook_handle && (
                  <a href={member.facebook_handle.startsWith('http') ? member.facebook_handle : `https://facebook.com/${member.facebook_handle}`} target="_blank" rel="noopener noreferrer" style={{ padding: '6px 14px', borderRadius: 20, background: TALLY_WASH, fontSize: 12, color: COLORS.primary, fontWeight: 500, textDecoration: 'none', border: '1px solid rgba(139, 215, 199, 0.45)' }}>
                    Facebook: {member.facebook_handle.replace(/^https?:\/\/(www\.)?facebook\.com\//i, '')}
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Connections — LAST (reorder, 2026-12-03). The stats
              row and the mutual-names line lived at the top of the
              main card, ahead of availability, bio, services and
              endorsements; a parent decides on those first, and
              the village she shares with this member is the
              garnish. Two tiles only: the "Days Overlap" tile is
              gone — the Availability section states the overlap in
              its one place. The mutual names render only when the
              trust RPC handed them over (a connected viewer);
              everyone else gets the count. */}
          <div style={{ ...PROFILE_CARD, padding: 24, marginTop: 16 }}>
            {trustCtx && trustCtx.mutual_names && trustCtx.mutual_names.length > 0 && (
              <p style={{ fontSize: 12.5, color: COLORS.textMuted, margin: '0 0 14px', fontFamily: 'Inter, sans-serif' }}>
                You both know {trustCtx.mutual_names.length === 1
                  ? trustCtx.mutual_names[0]
                  : trustCtx.mutual_names.length === 2
                    ? `${trustCtx.mutual_names[0]} and ${trustCtx.mutual_names[1]}`
                    : `${trustCtx.mutual_names[0]}, ${trustCtx.mutual_names[1]} and ${trustCtx.mutual_names[2]}`}
              </p>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              {[
                { n: connectionCount, label: 'Connections' },
                { n: mutualCount, label: 'Mutual' },
              ].map((stat, i) => (
                <div key={i} style={{ flex: 1, textAlign: 'center', padding: '12px 0', borderRadius: 16, background: TALLY_WASH, border: '1px solid rgba(139, 215, 199, 0.45)' }}>
                  <div style={{ fontSize: 20, fontWeight: 700, color: COLORS.primary }}>{stat.n}</div>
                  <div style={{ fontSize: 10, color: COLORS.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 500 }}>{stat.label}</div>
                </div>
              ))}
            </div>
          </div>

        </div>
      </div >
      {(member.avatar_url || member.photo_url) && (
        <PhotoLightbox
          photos={[{ url: (member.avatar_url || member.photo_url) as string, caption: null }]}
          index={avatarViewer}
          onClose={() => setAvatarViewer(null)}
          onNavigate={setAvatarViewer}
        />
      )}
    </>
  )
}
