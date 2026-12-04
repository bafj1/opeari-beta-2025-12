import { useState, useEffect } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { ageLabelFromKid, availabilityDaysOf, availabilityDetailOf, describeNeedSchedule, kindLabel, languagesText, needTitle, speaksText } from '../lib/sitHelpers';
import { SearchOptInChecklist } from '../components/profile/SearchOptIn';
import PhotoLightbox from '../components/common/PhotoLightbox';
import { useLang, strings } from '../lib/i18n';

// --- Shared Components ---

function Card({ children, style = {} }: { children: React.ReactNode, style?: React.CSSProperties }) {
  return (
    <div style={{
      // Facelift pilot — Profile (round 10): the keepsake's card
      // depth and mint border, matching the Home facelift chrome.
      backgroundColor: 'white', borderRadius: '24px', padding: '24px',
      border: '1px solid #8BD7C7',
      boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)', ...style,
    }}>
      {children}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <h3 style={{
      color: '#1E6B4E', fontSize: '15px', fontWeight: 700,
      margin: '0 0 14px 0', fontFamily: 'Comfortaa, sans-serif',
      textTransform: 'uppercase', letterSpacing: '0.5px',
    }}>
      {children}
    </h3>
  );
}

function Tag({ children, variant = 'teal' }: { children: React.ReactNode, variant?: 'teal' | 'pink' | 'green' | 'gray' }) {
  const styles = {
    teal: { backgroundColor: 'rgba(139,215,199,0.2)', color: '#1E6B4E' },
    pink: { backgroundColor: 'rgba(248,195,179,0.3)', color: '#1E6B4E' },
    green: { backgroundColor: '#1E6B4E', color: 'white' },
    gray: { backgroundColor: '#F3F4F6', color: '#546E5C' },
  };
  return (
    <span style={{
      ...styles[variant],
      padding: '4px 14px', borderRadius: '20px', fontSize: '13px',
      fontWeight: 500, display: 'inline-block', fontFamily: 'Comfortaa, sans-serif',
    }}>
      {children}
    </span>
  );
}

function EmptyState({ message, action }: { message: string, action: string }) {
  return (
    <div style={{ textAlign: 'center', padding: '16px 8px' }}>
      <p style={{ color: '#9CA3AF', fontSize: '14px', margin: '0 0 10px 0', lineHeight: 1.5 }}>{message}</p>
      <Link to="/settings" style={{ color: '#E07A5F', fontSize: '13px', fontWeight: 600, textDecoration: 'none' }}>
        + {action}
      </Link>
    </div>
  );
}

function CollapsedEmptyState({ label, linkText, link }: { label: string, linkText: string, link?: string }) {
  return (
    <div style={{
      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
      padding: '14px 20px', backgroundColor: 'white', borderRadius: '20px',
      border: '1px solid rgba(139, 215, 199, 0.55)',
      boxShadow: '0 6px 20px rgba(30, 107, 78, 0.10), 0 1px 4px rgba(30, 107, 78, 0.05)',
    }}>
      <span style={{ color: '#546E5C', fontSize: '14px', fontWeight: 600 }}>{label}</span>
      <Link to={link || "/settings"} style={{ color: '#E07A5F', fontSize: '13px', fontWeight: 600, textDecoration: 'none' }}>
        + {linkText}
      </Link>
    </div>
  );
}

// Section Edit link (round 3): every profile section, in your own
// view, deep-links to the exact Settings panel where that fact lives.
function EditLink({ to }: { to: string }) {
  return (
    <Link to={to} style={{ color: '#E07A5F', fontSize: '13px', fontWeight: 600, textDecoration: 'none' }}>Edit</Link>
  );
}

function SectionTitleWithEdit({ children, to, show }: { children: React.ReactNode, to: string, show: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
      <SectionTitle>{children}</SectionTitle>
      {show && <EditLink to={to} />}
    </div>
  );
}

function CheckItem({ checked, label }: { checked: boolean, label: string }) {
  // Profiles show only what is true: an unchecked preference renders
  // nothing on any profile view.
  if (!checked) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '6px 0' }}>
      <div style={{
        width: 20, height: 20, borderRadius: '50%',
        backgroundColor: checked ? '#1E6B4E' : 'transparent',
        border: checked ? 'none' : '2px solid #D1D5DB',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        {checked && (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12" />
          </svg>
        )}
      </div>
      <span style={{ color: checked ? '#374151' : '#9CA3AF', fontSize: '14px' }}>{label}</span>
    </div>
  );
}

// --- Constants ---

const statusColors: Record<string, string> = { open: '#F8C3B3', covered: '#1E6B4E', closed: '#D1D5DB' };
const statusLabels: Record<string, string> = { open: 'Looking', covered: 'Covered', closed: 'Past' };

const dayAbbr: Record<string, string> = { mon: 'M', tue: 'T', wed: 'W', thu: 'T', fri: 'F', sat: 'S', sun: 'S' };
const dayFull: Record<string, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
const allDays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

// --- Main Component ---

export default function Profile() {
  const { id: routeId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  // Build #9: a sitter's languages render in the viewer's language —
  // on her own profile in Spanish, "Habla español, inglés" reads as
  // the asset it is.
  const lang = useLang();
  const [profile, setProfile] = useState<any>(null);
  // Tap-to-enlarge for the profile photo (build #7).
  const [avatarViewer, setAvatarViewer] = useState<number | null>(null);
  const [careNeeds, setCareNeeds] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'own' | 'public'>('own');
  const [connectionCount, setConnectionCount] = useState(0);
  const [endorsementCount, setEndorsementCount] = useState(0);
  const [sessionsCompleted, setSessionsCompleted] = useState(0);
  const [hasKids, setHasKids] = useState(false);
  const [profileKids, setProfileKids] = useState<{ id: string; first_name: string | null; name: string | null; birthday: string | null }[]>([]);
  const [isOwnProfile, setIsOwnProfile] = useState(true);
  // Round 6 (fix 8): the search opt-in's answer state for the
  // Profile Strength checklist. null = not countable yet (not a
  // caregiver, someone else's profile, or the round-6 column has
  // not landed); true/false once the member row says.
  const [searchAnswered, setSearchAnswered] = useState<boolean | null>(null);
  // Certification proof (2026-12-03): stated vs documented counts
  // for the Profile Strength checklist's proof item, from
  // get_caregiver_profile_facts. null = not countable (not a
  // caregiver, someone else's profile, or the migration has not
  // landed) — the item then simply does not appear.
  const [certProof, setCertProof] = useState<{ stated: number; proven: number } | null>(null);

  useEffect(() => {
    const load = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setLoading(false);
        return;
      }

      const targetId = routeId && routeId !== user.id ? routeId : user.id;
      const viewingOther = targetId !== user.id;
      setIsOwnProfile(!viewingOther);

      if (viewingOther) {
        // VIEWING SOMEONE ELSE: Check connection first
        const { data: statusData } = await supabase.rpc('get_connection_status', {
          user_a: user.id,
          user_b: targetId
        });

        if (statusData !== 'accepted') {
          // Not connected — redirect to preview page
          navigate(`/member/${targetId}`, { replace: true });
          return;
        }

        // Connected — fetch from members_connected view
        setViewMode('public'); // Force read-only mode
        const { data, error } = await supabase
          .from('members_connected')
          .select('*')
          .eq('id', targetId)
          .single();

        if (error || !data) {
          navigate(`/member/${targetId}`, { replace: true });
          return;
        }

        setProfile(data);

        // Fetch their care needs
        const { data: needs } = await supabase
          .from('care_needs')
          .select('*')
          .eq('member_id', targetId)
          .eq('is_active', true);
        if (needs) setCareNeeds(needs);

        // Fetch their connection count
        const { data: countData } = await supabase.rpc('get_connection_count', { user_id: targetId });
        setConnectionCount(countData || 0);

      } else {
        // VIEWING OWN PROFILE: Existing logic (unchanged)
        setViewMode('own');
        const { data, error } = await supabase
          .from('members')
          .select('*')
          .eq('id', user.id)
          .single();

        if (!error && data) setProfile(data);
        // Round 6 (fix 8): the opt-in's answer rides the same row —
        // the stamp, or the flag already on (Settings counts as her
        // answer). The column arrives with the round-6 migration;
        // before that the key is absent and the item stays
        // uncounted rather than unanswerable.
        if (!error && data) {
          setSearchAnswered('search_prompt_answered_at' in data
            ? (!!(data as any).search_prompt_answered_at || (data as any).privacy_appear_in_search === true)
            : null);
        }

        const { data: needs } = await supabase
          .from('care_needs')
          .select('*')
          .eq('member_id', user.id)
          .eq('is_active', true);
        if (needs) setCareNeeds(needs);

        const { data: countData } = await supabase.rpc('get_connection_count', { user_id: user.id });
        setConnectionCount(countData || 0);
      }

      // Caregiver languages may live on caregiver_profiles rather than
      // the member row — merge them in so the profile shows both.
      try {
        const profId = targetId ?? user.id;
        const { data: cp } = await supabase
          .from('caregiver_profiles')
          .select('languages, hourly_rate, help_with')
          .eq('user_id', profId)
          .maybeSingle();
        if (cp && ((cp.languages && cp.languages.length > 0) || cp.hourly_rate != null || (cp.help_with && cp.help_with.length > 0))) {
          setProfile((prev: any) => {
            if (!prev) return prev;
            const merged = [...(prev.languages || [])];
            for (const l of (cp.languages as string[] | null) || []) {
              if (!merged.some((x: string) => x.toLowerCase() === l.toLowerCase())) merged.push(l);
            }
            return { ...prev, languages: merged, cgRate: cp.hourly_rate ?? prev.cgRate ?? null, helpWith: cp.help_with || [] };
          });
        }
      } catch { /* additive only */ }

      // Rate basis (Build #3, G-G): its own best-effort query, like
      // MemberProfile's — it feeds the Profile Strength checklist's
      // basis item, and a missing column must never take the rate
      // merge above down with it.
      try {
        const profId = targetId ?? user.id;
        const { data: basisRow } = await supabase
          .from('caregiver_profiles')
          .select('rate_basis_children')
          .eq('user_id', profId)
          .maybeSingle();
        const basis = (basisRow as any)?.rate_basis_children;
        if (typeof basis === 'number' && Number.isInteger(basis) && basis >= 1 && basis <= 12) {
          setProfile((prev: any) => (prev ? { ...prev, cgRateBasis: basis } : prev));
        }
      } catch { /* basis is annotation only */ }

      // Certification proof counts — own profile only (the
      // checklist is an own-view surface). The RPC returns null
      // for non-caregivers, which keeps the item hidden for them.
      try {
        if (!viewingOther) {
          const { data: facts } = await supabase.rpc('get_caregiver_profile_facts', { p_member_id: user.id });
          if (facts && typeof (facts as any).stated_cert_count === 'number') {
            setCertProof({
              stated: (facts as any).stated_cert_count,
              proven: (facts as any).proven_cert_count || 0,
            });
          }
        }
      } catch { /* additive only */ }

      // Endorsement count + children existence — the truthful inputs
      // to the Profile Strength checklist (round 3).
      try {
        const profId = targetId ?? user.id;
        const { count } = await supabase
          .from('endorsements')
          .select('id', { count: 'exact', head: true })
          .eq('recipient_id', profId)
          .eq('is_visible', true);
        setEndorsementCount(count || 0);
        // Batch 2: the parent's real third stat — care sessions
        // completed as the family (their own bookings, so the
        // participants-only sits policy serves the count honestly
        // on this, their own page).
        const { count: sitCount } = await supabase
          .from('sits')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'completed')
          .or(`family_member_id.eq.${profId},co_parent_member_id.eq.${profId}`);
        setSessionsCompleted(sitCount || 0);
        // Children come from the kids table via the RLS-gated display
        // view — never from members.kids_ages / children_age_groups,
        // which are stale hand-entered fields. (The old probe queried
        // kids.family_id, a column that does not exist, and silently
        // returned nothing.)
        const { data: kidRows } = await supabase
          .from('member_kids_display')
          .select('id, first_name, name, birthday')
          .eq('user_id', profId);
        setProfileKids(kidRows || []);
        setHasKids(!!(kidRows && kidRows.length > 0));
      } catch { /* additive only */ }

      setLoading(false);
    };
    load();
  }, [routeId]);

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#fffaf5' }}>
        <div style={{ width: 40, height: 40, border: '4px solid #F8C3B3', borderTopColor: '#1E6B4E', borderRadius: '50%', animation: 'spin 1s linear infinite' }}>
          <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <div style={{ textAlign: 'center', padding: '40px', backgroundColor: '#fffaf5', minHeight: '100vh' }}>
        <h2 style={{ color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif' }}>Profile not found</h2>
        <Link to="/settings" style={{ color: '#E07A5F', fontWeight: 600 }}>Go to Settings</Link>
      </div>
    );
  }

  const p = profile;

  // Availability days from the one canonical derivation (stored
  // schedule first, then availability_days) — the same source the
  // public profile view uses, so the two views cannot disagree.
  const availDays = availabilityDaysOf(p);
  const availDetail = availabilityDetailOf(p);

  // Completeness Calculation (round 3 rebuild): the checklist is the
  // fields matching actually uses — photo, bio, languages, rate and
  // availability for caregivers, endorsements, children info for
  // parents — and every missing item links to its real editor. (The
  // old list linked "Set care preferences" to a parked panel and
  // counted a phone number and social links, which matching ignores.)
  // Suggestions are role-aware: a caregiver-only profile is never
  // prompted to add children info.
  const isCaregiverOnly = profile.role === 'caregiver';
  const isCaregiverRole = profile.role === 'caregiver' || profile.role === 'both';
  const fields = [
    { done: !!profile.avatar_url, label: "Add a profile photo", link: "/settings?tab=profile" },
    { done: !!profile.bio && profile.bio.length > 10, label: "Write your bio", link: "/settings?tab=profile" },
    { done: profile.languages?.length > 0, label: "Add languages", link: "/settings?tab=profile" },
    ...(isCaregiverRole
      ? [
          { done: (profile as any).cgRate != null, label: "Set your hourly rate", link: "/settings?tab=profile" },
          // Build #3 (G-G): a rate without its basis renders bare
          // everywhere — prompt for the basis only once a rate
          // exists (the rate item above owns the no-rate case). The
          // checklist is the skip-and-edit-later surface: the item
          // waits here until she sets it in Caregiver Details.
          ...((profile as any).cgRate != null
            ? [{ done: (profile as any).cgRateBasis != null, label: "Say how many children your rate covers", link: "/settings?tab=profile" }]
            : []),
          { done: availDays.length > 0, label: "Set your availability", link: "/settings?tab=schedule" },
        ]
      : []),
    // Certification proof (2026-12-03): asked only of a caregiver
    // who has stated certifications — a stated certification shows
    // on her profile only with its document on file, so the item
    // completes when every stated one is backed. It is a prompt,
    // never a gate: nothing locks or hides while it waits here.
    ...(isCaregiverRole && certProof && certProof.stated > 0
      ? [{ done: certProof.proven >= certProof.stated, label: "Add proof for your certifications", link: "/settings?tab=profile" }]
      : []),
    { done: endorsementCount > 0, label: "Get an endorsement", link: "/settings?tab=reviews" },
    ...(!isCaregiverOnly
      ? [{ done: hasKids, label: "Add children info", link: "/settings?tab=children" }]
      : []),
  ];
  // Round 6 (fix 8): once everything else on the checklist is
  // done, one more item appears — "Appear in search," asked as a
  // real choice with its own buttons (SearchOptInChecklist below),
  // not a link. It counts toward the total only while it is being
  // asked; either answer completes it.
  const restComplete = fields.every(f => f.done);
  const searchCounted = viewMode === 'own' && isCaregiverRole && searchAnswered !== null && restComplete;
  const completed = fields.filter(f => f.done).length + (searchCounted && searchAnswered ? 1 : 0);
  const totalFields = fields.length + (searchCounted ? 1 : 0);
  const pct = totalFields > 0 ? Math.round((completed / totalFields) * 100) : 100;

  // "Open to" — the kinds of care a caregiver says yes to, from their
  // stated care kinds. Omitted entirely when nothing is stored.
  const openToKinds = (() => {
    if (!isCaregiverRole) return [] as string[];
    const labels: Record<string, string> = {
      babysitter: 'Babysitter', babysitting: 'Babysitter', date_night: 'Babysitter',
      nanny: 'Nanny', full_time_nanny: 'Nanny', part_time_nanny: 'Nanny',
      mothers_helper: "Mother's helper", mother_helper: "Mother's helper", mothershelper: "Mother's helper",
      overnight: 'Overnight',
    };
    const out: string[] = [];
    for (const raw of [...(p.care_types || []), ...(p.care_offer_options || [])]) {
      const label = labels[String(raw).toLowerCase()];
      if (label && !out.includes(label)) out.push(label);
    }
    if (p.available_overnight && !out.includes('Overnight')) out.push('Overnight');
    return out;
  })();

  // Helper to format role
  const getRoleLabel = (role: string) => {
    if (role === 'family') return 'Parent';
    if (role === 'caregiver') return 'Caregiver';
    if (role === 'both') return 'Parent & Caregiver';
    return 'Member';
  };

  // Filter stats for public view. Batch 2: the third stat is a
  // real number now, shaped by role (the profile-page review's
  // recommendation) — a caregiver's endorsements received, a
  // parent's completed care sessions. The hard-coded 'References'
  // dash that sat here for every member is gone.
  const PS = strings(lang).profileStats;
  const statsDataRaw = [
    { label: PS.careNeeds, value: careNeeds.length },
    { label: PS.connections, value: connectionCount },
    isCaregiverRole
      ? { label: PS.endorsements, value: endorsementCount }
      : { label: PS.careSessions, value: sessionsCompleted },
  ];

  const visibleStats = viewMode === 'public'
    ? statsDataRaw.filter(s => s.value !== 0)
    : statsDataRaw;

  // Fix 2: If public view and only care needs has data, maybe show just that. 
  // Spec: "If public view, only show stats with real numeric values." (Done above)
  const showStatsBar = visibleStats.length > 0;

  // Profile pilot: "What I Can Offer" is removed from the profile —
  // it belongs to the parked shared-care concept and returns with
  // it, as structured chips on a connections-only card if it ever
  // does. The members.support_offered column is untouched.

  // "Goes by" — the preferred name headlines the profile when set
  // (members.preferred_name; undefined until the pilot migration
  // ships, so this falls back to first_name today).
  const displayFirst = (p.preferred_name || '').trim() || p.first_name;
  const hasPreferredName = !!(p.preferred_name || '').trim() && (p.preferred_name || '').trim() !== p.first_name;

  return (
    <div style={{ backgroundColor: '#fffaf5', minHeight: '100vh', fontFamily: 'Comfortaa, sans-serif', paddingBottom: '48px' }}>
      <style>{`
        @media (max-width: 768px) {
          .profile-grid { grid-template-columns: 1fr !important; }
          .profile-header-content { flex-direction: column !important; align-items: center !important; text-align: center; }
          .profile-stats { grid-template-columns: repeat(${Math.max(1, Math.min(3, visibleStats.length))}, 1fr) !important; }
          .profile-availability { flex-direction: column !important; gap: 16px !important; }
          .profile-availability-divider { display: none !important; }
        }
      `}</style>

      <div style={{ maxWidth: '960px', margin: '0 auto', padding: '0 16px' }}>

        {/* === SECTION 1: GRADIENT BANNER + HEADER === */}
        {!isOwnProfile && (
          <button
            onClick={() => navigate(-1)}
            style={{
              display: 'inline-flex', alignItems: 'center', gap: '4px',
              color: '#4A6163', fontSize: '14px', marginBottom: '12px',
              background: 'none', border: 'none', cursor: 'pointer',
              fontFamily: 'Comfortaa, sans-serif',
            }}
          >
            <svg width="16" height="16" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </button>
        )}
        <div style={{ position: 'relative', marginBottom: '24px' }}>
          {/* Banner */}
          <div style={{
            // Facelift: the keepsake band — flat deep green with its
            // soft mint (0.25) and coral (0.35) circles, no gradient.
            background: '#1E6B4E',
            borderRadius: '0 0 24px 24px',
            height: '140px',
            position: 'relative',
            overflow: 'hidden',
          }}>
            <div aria-hidden="true" style={{ position: 'absolute', width: 170, height: 170, borderRadius: '50%', background: '#8BD7C7', opacity: 0.25, top: -96, right: -44 }} />
            <div aria-hidden="true" style={{ position: 'absolute', width: 96, height: 96, borderRadius: '50%', background: '#F8C3B3', opacity: 0.35, bottom: -52, right: 110 }} />
            <div aria-hidden="true" style={{ position: 'absolute', width: 64, height: 64, borderRadius: '50%', background: '#8BD7C7', opacity: 0.18, bottom: -30, left: 36 }} />

            {/* View toggle */}
            {isOwnProfile && (
              <div style={{ position: 'absolute', top: 16, right: 20, display: 'flex', gap: '8px' }}>
                <button onClick={() => setViewMode('own')} style={{
                  padding: '6px 14px', borderRadius: '8px', fontSize: '12px', fontWeight: 600,
                  border: 'none', cursor: 'pointer', fontFamily: 'Comfortaa',
                  backgroundColor: viewMode === 'own' ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.2)',
                  color: viewMode === 'own' ? '#1E6B4E' : 'white',
                }}>My View</button>
                <button onClick={() => setViewMode('public')} style={{
                  padding: '6px 14px', borderRadius: '8px', fontSize: '12px', fontWeight: 600,
                  border: 'none', cursor: 'pointer', fontFamily: 'Comfortaa',
                  backgroundColor: viewMode === 'public' ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.2)',
                  color: viewMode === 'public' ? '#1E6B4E' : 'white',
                }}>Public View</button>
              </div>
            )}
          </div>

          {/* Header Card */}
          <div style={{
            backgroundColor: 'white', borderRadius: '24px',
            padding: '0 32px 28px', marginTop: '-50px', position: 'relative',
            border: '1px solid #8BD7C7',
            boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)', marginLeft: '16px', marginRight: '16px',
          }}>
            <div className="profile-header-content" style={{ display: 'flex', alignItems: 'flex-end', gap: '20px', flexWrap: 'wrap' }}>
              {/* Avatar */}
              <div style={{
                width: 96, height: 96, borderRadius: '50%',
                border: '4px solid white', overflow: 'hidden',
                backgroundColor: '#e6f4f1', display: 'flex',
                alignItems: 'center', justifyContent: 'center',
                marginTop: '-24px', flexShrink: 0,
                boxShadow: '0 4px 12px rgba(30, 107, 78, 0.18)',
              }}>
                {p.avatar_url ? (
                  <button
                    type="button"
                    onClick={() => setAvatarViewer(0)}
                    aria-label="View your photo full size"
                    style={{ display: 'block', width: '100%', height: '100%', padding: 0, border: 'none', background: 'none', cursor: 'zoom-in' }}
                  >
                    <img src={p.avatar_url} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
                  </button>
                ) : (
                  <span style={{ fontSize: '36px', fontWeight: 700, color: '#1E6B4E' }}>{p.first_name?.[0]}</span>
                )}
              </div>

              <div style={{ flex: 1, minWidth: '200px', paddingTop: '28px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', width: '100%' }}>
                  <div style={{ width: '100%' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', width: '100%', flexWrap: 'wrap', gap: '12px' }}>
                      <div>
                        <h1 style={{ fontSize: '26px', fontWeight: 700, color: '#1E6B4E', margin: 0 }}>
                          {displayFirst} {p.privacy_show_full_name ? (p.last_name?.[0] || "") + "." : ""}
                          {viewMode === 'own' && <span style={{ color: '#9CA3AF', fontSize: '16px', fontWeight: 400, marginLeft: '8px' }}>(You)</span>}
                        </h1>
                        {hasPreferredName && (
                          <p style={{ color: '#546E5C', fontSize: '13px', margin: '4px 0 0', fontFamily: 'Inter, sans-serif' }}>
                            {viewMode === 'own'
                              ? `You go by ${p.preferred_name.trim()}`
                              : `${p.first_name} ${p.last_name ? `${p.last_name[0]}.` : ''} · goes by ${p.preferred_name.trim()}`}
                          </p>
                        )}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '6px', flexWrap: 'wrap', justifyContent: 'inherit' }}>
                          <span style={{
                            backgroundColor: p.role === 'caregiver' ? '#8bd7c7' : '#1E6B4E',
                            color: p.role === 'caregiver' ? '#1E6B4E' : 'white',
                            padding: '3px 16px', borderRadius: '20px', fontSize: '12px', fontWeight: 600,
                          }}>
                            {getRoleLabel(p.role)}
                          </span>
                          {p.privacy_show_location && (p.neighborhood || p.zip_code) && (
                            <span style={{ color: '#546E5C', fontSize: '14px' }}>{p.neighborhood || p.zip_code}</span>
                          )}
                          <span style={{ color: '#D1D5DB' }}>·</span>
                          <span style={{ color: '#9CA3AF', fontSize: '13px' }}>
                            Since {new Date(p.created_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                          </span>
                        </div>
                        {/* Round 6 (fix 3): the session-rating
                            aggregate is retired — endorsements, not
                            reviews. See MemberProfile for the note. */}
                      </div>

                      {/* Header Buttons */}
                      <div style={{ marginTop: '4px' }}>
                        {viewMode === 'own' ? (
                          <Link to="/settings" style={{
                            backgroundColor: '#8bd7c7', color: '#1E6B4E',
                            padding: '10px 24px', borderRadius: '10px', fontWeight: 700,
                            border: 'none', cursor: 'pointer', fontSize: '14px', fontFamily: 'Comfortaa',
                            textDecoration: 'none', display: 'inline-block'
                          }}>
                            Edit Profile
                          </Link>
                        ) : isOwnProfile ? null : (
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <button
                              onClick={() => navigate(`/messages/${routeId}`)}
                              style={{
                                backgroundColor: '#1E6B4E', color: 'white',
                                padding: '10px 24px', borderRadius: '10px', fontWeight: 700,
                                border: 'none', cursor: 'pointer', fontSize: '14px', fontFamily: 'Comfortaa',
                              }}
                            >
                              Message
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* No verification badges: Opeari does not run
                        background checks or verify identities, so the
                        header shows none. The honest line lives in the
                        Trust card below. */}

                    {/* Bio */}
                    {p.bio ? (
                      <p style={{ color: '#4B5563', fontSize: '14px', lineHeight: 1.6, margin: '14px 0 0', maxWidth: '600px', whiteSpace: 'pre-wrap' }}>
                        {p.bio}
                      </p>
                    ) : viewMode === 'own' ? (
                      <Link to="/settings" style={{ display: 'block', color: '#9CA3AF', fontSize: '14px', margin: '14px 0 0', textDecoration: 'none' }}>
                        + Add a bio to introduce yourself to your village
                      </Link>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* === SECTION 2: STATS BAR === */}
        {showStatsBar && (
          <div className="profile-stats" style={{
            display: 'grid', gridTemplateColumns: `repeat(${visibleStats.length}, 1fr)`, gap: '16px',
            marginBottom: '24px',
          }}>
            {visibleStats.map(stat => (
              <Card key={stat.label} style={{ textAlign: 'center', padding: '16px' }}>
                <div style={{ fontSize: '22px', fontWeight: 700, color: '#1E6B4E' }}>{stat.value}</div>
                <div style={{ fontSize: '12px', color: '#546E5C', marginTop: '2px' }}>{stat.label}</div>
              </Card>
            ))}
          </div>
        )}

        {/* === SECTION 3: CARE NEEDS === */}
        {/* A caregiver-only profile never shows a Care Needs section —
            their Availability (Section 4) takes its place. */}
        {p.role !== 'caregiver' && (careNeeds.length > 0 || viewMode === 'own') && (
          <Card style={{ marginBottom: '24px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <div>
                <SectionTitle>Care Needs</SectionTitle>
                {viewMode === 'public' && (
                  <p style={{ color: '#546E5C', fontSize: '13px', margin: '-8px 0 0 0' }}>What this family is looking for</p>
                )}
              </div>
              {viewMode === 'own' && (
                <Link to="/care-needs" style={{
                  backgroundColor: '#8bd7c7', color: '#1E6B4E',
                  padding: '8px 18px', borderRadius: '8px', fontWeight: 600,
                  border: 'none', cursor: 'pointer', fontSize: '13px', fontFamily: 'Comfortaa',
                  textDecoration: 'none'
                }}>
                  + Add New
                </Link>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {careNeeds.length > 0 ? (
                careNeeds.map(need => (
                  <div key={need.id} style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    padding: '14px 18px', borderRadius: '12px',
                    border: '1px solid #f0f0f0',
                    borderLeft: `4px solid ${statusColors[need.status] || '#D1D5DB'}`,
                  }}>
                    <div>
                      <div style={{ fontWeight: 600, color: '#1E6B4E', fontSize: '15px', marginBottom: '4px' }}>
                        {needTitle(need) || kindLabel(need)}
                      </div>
                      <div style={{ color: '#546E5C', fontSize: '13px', marginTop: '3px' }}>
                        {describeNeedSchedule(need)}
                      </div>
                    </div>
                    <Tag variant={need.status === 'covered' ? 'green' : need.status === 'open' ? 'pink' : 'gray'}>
                      {statusLabels[need.status] || need.status}
                    </Tag>
                  </div>
                ))
              ) : (
                <EmptyState message="Post what you're looking for so your village can help." action="Create a care need" />
              )}
            </div>
          </Card>
        )}

        {/* === SECTION 4: AVAILABILITY === */}
        {/* Availability is a caregiver signal: it renders only on
            caregiver and 'both' profiles, in every view mode. A
            parent-only profile never gets it — not even in own view
            (walkthrough build; the legacy own-view render is what
            put an AVAILABILITY block on Breada's parent profile).
            The Settings page already gates the same way. */}
        {(p.role === 'caregiver' || p.role === 'both') && (
        <Card style={{ marginBottom: '24px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
            <SectionTitle>Availability</SectionTitle>
            {viewMode === 'own' && (
              <Link to="/settings?tab=schedule" style={{ color: '#E07A5F', fontSize: '13px', fontWeight: 600, textDecoration: 'none' }}>Edit</Link>
            )}
          </div>
          {/* ONE visual system (availability display fix,
              2026-12-03): the day bubbles carry the days and each
              available day's hours ride directly under its bubble
              as a micro-label from availabilityDetailOf — the same
              derivation the member profile uses, so the two views
              cannot disagree. The separate time-block tag cluster
              that used to float beside the bubbles is gone: it
              restated the same facts in a second format, detached
              from the days they belonged to. */}
          <div className="profile-availability" style={{ display: 'flex', alignItems: 'flex-start', gap: '24px', flexWrap: 'wrap' }}>
            {/* Day circles with per-day hour micro-labels.
                Geometry (defect fix, 2026-12-03): the row is capped
                at its natural 328px (7x40px + gaps) but shrinks with
                the card via width:min(328px, 100%), and each column
                flexes with a 40px cap — the previous fixed 328px row
                pushed the Sunday column past the right edge of the
                card at 360px, the same clip the member profile had. */}
            <div style={{ display: 'flex', gap: '8px', width: 'min(328px, 100%)' }}>
              {allDays.map(d => {
                const isAvailable = availDays.includes(d);
                return (
                  <div key={d} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px', flex: '1 1 0', minWidth: 0, maxWidth: 40 }}>
                    <div style={{
                      width: 40, height: 40, borderRadius: '50%',
                      backgroundColor: isAvailable ? '#1E6B4E' : '#F3F4F6',
                      color: isAvailable ? 'white' : '#D1D5DB',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: '13px', fontWeight: 600,
                    }}>
                      {dayAbbr[d]}
                    </div>
                    <span style={{
                      fontSize: '10px',
                      color: isAvailable ? '#1E6B4E' : '#D1D5DB',
                      fontWeight: 500,
                    }}>
                      {dayFull[d].slice(0, 3)}
                    </span>
                    {isAvailable && availDetail.byDay[d] && (
                      <span style={{ fontSize: '9px', fontWeight: 600, color: '#1E6B4E', whiteSpace: 'nowrap', marginTop: '-2px' }}>
                        {availDetail.byDay[d]}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
            {availDetail.flexible && (
              <span style={{ fontSize: '10.5px', fontWeight: 600, color: '#1E6B4E', background: 'rgba(139, 215, 199, 0.25)', padding: '2px 8px', borderRadius: '999px', lineHeight: 1.5, alignSelf: 'center' }}>Flexible</span>
            )}
          </div>
          {openToKinds.length > 0 && (
            <p style={{ fontSize: '13.5px', color: '#2F3E34', margin: '14px 0 0 0', fontFamily: 'Inter, sans-serif' }}>
              <span style={{ color: '#546E5C', fontWeight: 600 }}>Open to: </span>{openToKinds.join(' · ')}
            </p>
          )}
          {((p as any).helpWith?.length > 0) && (
            <p style={{ fontSize: '13.5px', color: '#2F3E34', margin: '8px 0 0 0', fontFamily: 'Inter, sans-serif' }}>
              <span style={{ color: '#546E5C', fontWeight: 600 }}>Happy to help with: </span>{(p as any).helpWith.join(' · ')}
            </p>
          )}
        </Card>
        )}

        {/* === SECTION 5: TWO-COLUMN GRID === */}
        {/* === SECTION 5: GRID LAYOUT === */}
        {(() => {
          const hasLeftData =
            profileKids.length > 0 ||
            (p.languages?.length > 0);

          const useSingleColStack = viewMode === 'own' && !hasLeftData;

          if (useSingleColStack) {
            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>

                {/* 1. Profile Strength (Full Width) */}
                <Card style={{ border: '1px solid rgba(139,215,199,0.3)' }}>
                  <SectionTitle>Profile Strength</SectionTitle>
                  {pct < 100 && (
                    <p style={{ color: '#546E5C', fontSize: '12px', margin: '0 0 12px 0', lineHeight: 1.4 }}>
                      A complete profile helps your village know what to expect.
                    </p>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <span style={{ fontSize: '13px', color: '#546E5C' }}>{completed}/{totalFields} complete</span>
                    <span style={{ fontSize: '14px', fontWeight: 700, color: '#1E6B4E' }}>{pct}%</span>
                  </div>
                  <div style={{ height: '8px', backgroundColor: '#f0f0f0', borderRadius: '4px', overflow: 'hidden' }}>
                    <div style={{
                      height: '100%', width: `${pct}%`,
                      background: 'linear-gradient(90deg, #1E6B4E, #8bd7c7)',
                      borderRadius: '4px', transition: 'width 0.5s ease',
                    }} />
                  </div>
                  {fields.filter(f => !f.done).length > 0 && (
                    <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {fields.filter(f => !f.done).map(f => (
                        <Link key={f.label} to={f.link} style={{
                          color: '#E07A5F', fontSize: '13px', cursor: 'pointer',
                          display: 'flex', alignItems: 'center', gap: '6px', textDecoration: 'none'
                        }}>
                          <span style={{ fontSize: '16px', lineHeight: 1 }}>+</span> {f.label}
                        </Link>
                      ))}
                    </div>
                  )}
                  {searchCounted && !searchAnswered && (
                    <SearchOptInChecklist memberId={p.id} lang={lang} onAnswered={() => setSearchAnswered(true)} />
                  )}
                </Card>

                {/* (The grouped "References" placeholder row that
                    lived here is deleted — Batch 2, per the
                    profile-page review: a permanent empty prompt
                    for a number the page never filled. Endorsements
                    render on the member profile, and the count now
                    rides the stats bar for caregivers.) */}

                {/* 3. Preferences (Full Width) */}
                <Card>
                  <SectionTitleWithEdit to="/settings?tab=profile" show={viewMode === 'own'}>Preferences</SectionTitleWithEdit>
                  <CheckItem checked={!!p.comfortable_with_pets} label="Comfortable with pets" />
                  <CheckItem checked={!!p.smoke_free_required} label="Smoke-free environment" />
                  <CheckItem checked={!!p.willing_to_travel} label="Open to travel for care (trips with a family)" />
                  <CheckItem checked={!!p.available_overnight} label="Available overnight" />
                </Card>

                {/* 4. Trust (Full Width) */}
                <Card>
                  <SectionTitle>Trust</SectionTitle>
                  <p style={{ fontSize: '13px', color: '#546E5C', lineHeight: 1.6, margin: 0, fontFamily: 'Inter, sans-serif' }}>Opeari does not run background checks. Trust here comes from people who know you.</p>
                </Card>

                {/* 5. Social Connections */}
                {(p.instagram_handle || p.linkedin_url || p.facebook_url) ? (
                  <Card>
                    <SectionTitleWithEdit to="/settings?tab=profile" show={viewMode === 'own'}>Socials</SectionTitleWithEdit>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      {p.instagram_handle && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div style={{ width: 28, height: 28, borderRadius: '8px', backgroundColor: 'rgba(139,215,199,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <span style={{ fontSize: '14px', color: '#1E6B4E', fontWeight: 700 }}>IG</span>
                          </div>
                          <a href={`https://instagram.com/${p.instagram_handle.replace('@', '')}`} target="_blank" rel="noopener noreferrer" style={{ color: '#1E6B4E', fontSize: '14px', textDecoration: 'none' }}>
                            @{p.instagram_handle.replace("@", "")}
                          </a>
                        </div>
                      )}
                      {p.linkedin_url && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div style={{ width: 28, height: 28, borderRadius: '8px', backgroundColor: 'rgba(139,215,199,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <span style={{ fontSize: '14px', color: '#1E6B4E', fontWeight: 700 }}>in</span>
                          </div>
                          <a href={p.linkedin_url} target="_blank" rel="noopener noreferrer" style={{ color: '#1E6B4E', fontSize: '14px', textDecoration: 'none' }}>LinkedIn</a>
                        </div>
                      )}
                      {p.facebook_url && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div style={{ width: 28, height: 28, borderRadius: '8px', backgroundColor: 'rgba(139,215,199,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <span style={{ fontSize: '14px', color: '#1E6B4E', fontWeight: 700 }}>FB</span>
                          </div>
                          <a href={p.facebook_url} target="_blank" rel="noopener noreferrer" style={{ color: '#1E6B4E', fontSize: '14px', textDecoration: 'none' }}>Facebook</a>
                        </div>
                      )}
                    </div>
                  </Card>
                ) : (
                  // Collapsed Social
                  <CollapsedEmptyState label="Socials" linkText="Add social connections" link="/settings?tab=profile" />
                )}
              </div>
            )
          }

          return (
            <div className="profile-grid" style={{ display: 'grid', gridTemplateColumns: '3fr 2fr', gap: '24px' }}>

              {/* LEFT COLUMN */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>

                {/* Card A was "What I Can Offer" — removed in the
                    profile pilot (parked shared-care field; the
                    support_offered column itself is untouched). */}

                {/* Card B: Children — real kids from the kids table
                    (names + ages), never the members age-band fields.
                    The "add children info" prompt is for parents; a
                    caregiver-only profile never sees it. */}
                {profileKids.length > 0 ? (
                  <Card>
                    <SectionTitleWithEdit to="/settings?tab=children" show={viewMode === 'own'}>Children</SectionTitleWithEdit>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      {profileKids.map(kid => {
                        const name = (kid.first_name || kid.name || '').trim() || 'Child';
                        const age = ageLabelFromKid(kid);
                        return <Tag key={kid.id} variant="pink">{age ? `${name} · ${age}` : name}</Tag>;
                      })}
                    </div>
                  </Card>
                ) : (
                  viewMode === 'own' && p.role !== 'caregiver' && (
                    <CollapsedEmptyState label="Children" linkText="Add children info" link="/settings?tab=children" />
                  )
                )}

                {/* Card C: Languages */}
                {(p.languages?.length > 0) ? (
                  <Card>
                    <SectionTitleWithEdit to="/settings?tab=profile" show={viewMode === 'own'}>Languages</SectionTitleWithEdit>
                    <p style={{ fontSize: '13.5px', color: '#2F3E34', margin: '0 0 10px 0', fontFamily: 'Inter, sans-serif' }}>
                      {speaksText(p.languages, lang)}
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                      {p.languages.map((l: string) => {
                        const esName = languagesText([l], 'es');
                        return <Tag key={l}>{lang === 'es' && esName ? esName.charAt(0).toUpperCase() + esName.slice(1) : l}</Tag>;
                      })}
                    </div>
                  </Card>
                ) : (
                  viewMode === 'own' && (
                    <CollapsedEmptyState label="Languages" linkText="Add languages" link="/settings?tab=profile" />
                  )
                )}

                {/* (Card D, the second "References" placeholder,
                    is deleted with its twin above — Batch 2.) */}

              </div>

              {/* RIGHT COLUMN */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>

                {/* Card E: Profile Strength (Own View Only) */}
                {viewMode === 'own' && (
                  <Card style={{ border: '1px solid rgba(139,215,199,0.3)' }}>
                    <SectionTitle>Profile Strength</SectionTitle>
                    {pct < 100 && (
                      <p style={{ color: '#546E5C', fontSize: '12px', margin: '0 0 12px 0', lineHeight: 1.4 }}>
                        A complete profile helps your village know what to expect.
                      </p>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                      <span style={{ fontSize: '13px', color: '#546E5C' }}>{completed}/{totalFields} complete</span>
                      <span style={{ fontSize: '14px', fontWeight: 700, color: '#1E6B4E' }}>{pct}%</span>
                    </div>
                    <div style={{ height: '8px', backgroundColor: '#f0f0f0', borderRadius: '4px', overflow: 'hidden' }}>
                      <div style={{
                        height: '100%', width: `${pct}%`,
                        background: 'linear-gradient(90deg, #1E6B4E, #8bd7c7)',
                        borderRadius: '4px', transition: 'width 0.5s ease',
                      }} />
                    </div>
                    {fields.filter(f => !f.done).length > 0 && (
                      <div style={{ marginTop: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {fields.filter(f => !f.done).map(f => (
                          <Link key={f.label} to={f.link} style={{
                            color: '#E07A5F', fontSize: '13px', cursor: 'pointer',
                            display: 'flex', alignItems: 'center', gap: '6px', textDecoration: 'none'
                          }}>
                            <span style={{ fontSize: '16px', lineHeight: 1 }}>+</span> {f.label}
                          </Link>
                        ))}
                      </div>
                    )}
                    {searchCounted && !searchAnswered && (
                      <SearchOptInChecklist memberId={p.id} lang={lang} onAnswered={() => setSearchAnswered(true)} />
                    )}
                  </Card>
                )}

                {/* Card F: Preferences */}
                {/* PUBLIC VIEW: Hide Preferences if all unchecked */}
                {(() => {
                  const hasAnyPref = p.comfortable_with_pets || p.smoke_free_required || p.willing_to_travel || p.available_overnight;
                  if (viewMode === 'public' && !hasAnyPref) return null;

                  return (
                    <Card>
                      <SectionTitleWithEdit to="/settings?tab=profile" show={viewMode === 'own'}>Preferences</SectionTitleWithEdit>
                      <CheckItem checked={!!p.comfortable_with_pets} label="Comfortable with pets" />
                      <CheckItem checked={!!p.smoke_free_required} label="Smoke-free environment" />
                      <CheckItem checked={!!p.willing_to_travel} label="Open to travel for care (trips with a family)" />
                      <CheckItem checked={!!p.available_overnight} label="Available overnight" />
                      {(p.role === 'caregiver' || p.role === 'both') && (
                        <CheckItem checked={!!p.has_transportation} label="Has a car and a driver's license" />
                      )}
                    </Card>
                  );
                })()}

                {/* Card G: Trust */}
                <Card>
                  <SectionTitle>Trust</SectionTitle>
                  <p style={{ fontSize: '13px', color: '#546E5C', lineHeight: 1.6, margin: 0, fontFamily: 'Inter, sans-serif' }}>Opeari does not run background checks. Trust here comes from people who know you.</p>
                </Card>

                {/* Card H: Social Connections */}
                {(p.instagram_handle || p.linkedin_url || p.facebook_url) ? (
                  <Card>
                    <SectionTitleWithEdit to="/settings?tab=profile" show={viewMode === 'own'}>Socials</SectionTitleWithEdit>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      {p.instagram_handle && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div style={{ width: 28, height: 28, borderRadius: '8px', backgroundColor: 'rgba(139,215,199,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <span style={{ fontSize: '14px', color: '#1E6B4E', fontWeight: 700 }}>IG</span>
                          </div>
                          <a href={`https://instagram.com/${p.instagram_handle.replace('@', '')}`} target="_blank" rel="noopener noreferrer" style={{ color: '#1E6B4E', fontSize: '14px', textDecoration: 'none' }}>
                            @{p.instagram_handle.replace("@", "")}
                          </a>
                        </div>
                      )}
                      {p.linkedin_url && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div style={{ width: 28, height: 28, borderRadius: '8px', backgroundColor: 'rgba(139,215,199,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <span style={{ fontSize: '14px', color: '#1E6B4E', fontWeight: 700 }}>in</span>
                          </div>
                          <a href={p.linkedin_url} target="_blank" rel="noopener noreferrer" style={{ color: '#1E6B4E', fontSize: '14px', textDecoration: 'none' }}>LinkedIn</a>
                        </div>
                      )}
                      {p.facebook_url && (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <div style={{ width: 28, height: 28, borderRadius: '8px', backgroundColor: 'rgba(139,215,199,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <span style={{ fontSize: '14px', color: '#1E6B4E', fontWeight: 700 }}>FB</span>
                          </div>
                          <a href={p.facebook_url} target="_blank" rel="noopener noreferrer" style={{ color: '#1E6B4E', fontSize: '14px', textDecoration: 'none' }}>Facebook</a>
                        </div>
                      )}
                    </div>
                  </Card>
                ) : (
                  // Collapsed when empty in own view
                  viewMode === 'own' && (
                    <CollapsedEmptyState label="Socials" linkText="Add social connections" link="/settings?tab=profile" />
                  )
                )}

              </div>
            </div>
          );
        })()}
      </div>
      {p.avatar_url && (
        <PhotoLightbox
          photos={[{ url: p.avatar_url, caption: null }]}
          index={avatarViewer}
          onClose={() => setAvatarViewer(null)}
          onNavigate={setAvatarViewer}
        />
      )}
    </div >
  );
}