import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useViewer } from '../hooks/useViewer';
import { MessageCircle, Loader2, UserPlus, Search, Check, MapPin } from 'lucide-react';
import { careTypePhrase, memberLabel, rateWithBasisText } from '../lib/sitHelpers';
import InvitePrompt from '../components/common/InvitePrompt';
import { EmptyPear, HOME_PAGE_BACKGROUND, PEACH_CARD_CLASS, SectionHeading } from '../components/Dashboard/homeChrome';

// My Village pilot: each section previews at most this many people;
// a "Show all N" toggle expands the rest in place.
const SECTION_PREVIEW_COUNT = 6;

// My Village — the member's connections as a compact people
// directory: one row per person (rows pass, 2026-12-03).
// Sort: people with a sit first (upcoming sits before past sits),
// then alphabetical by first name. "Looking for" always renders as a
// human label — bios carry it as "Looking for: <slug>", and raw slugs
// never reach the screen.
function lookingForLabel(member: any): string | null {
  const bio: string = member.bio || '';
  const m = bio.match(/^Looking for:\s*(.+)$/im);
  const slug = (m ? m[1] : (member.care_types && member.care_types[0]) || '').trim();
  if (!slug) return null;
  return `Looking for ${careTypePhrase(slug)}`;
}

export default function Connections() {
  const { viewer, loading: viewerLoading } = useViewer();
  const [connections, setConnections] = useState<any[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());
  // Chunk 2: the Family strip starts collapsed (slim row).
  const [familyExpanded, setFamilyExpanded] = useState(false);

  const toggleSection = (key: string) => {
    setExpandedSections(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  };

  useEffect(() => {
    async function fetchConnections() {
      if (!viewer?.member?.id) return;
      setLoading(true);
      try {
        const myId = viewer.member.id;

        const { data: conns, error: connErr } = await supabase
          .from('connections')
          .select('requester_id, recipient_id, created_at')
          .or(`requester_id.eq.${myId},recipient_id.eq.${myId}`)
          .eq('status', 'accepted')
          .order('created_at', { ascending: false });

        if (connErr) throw connErr;

        const connectedIds = (conns || []).map(c =>
          c.requester_id === myId ? c.recipient_id : c.requester_id
        );

        if (connectedIds.length === 0) {
          setConnections([]);
          setLoading(false);
          return;
        }

        const [{ data: members, error: memErr }, { data: sits }] = await Promise.all([
          supabase
            .from('members_connected')
            .select('id, first_name, last_name, role, zip_code, neighborhood, privacy_show_location, care_types, availability_days, avatar_url, bio, is_test')
            .in('id', connectedIds),
          supabase
            .from('sits')
            .select('family_member_id, caregiver_member_id, status')
            .or(`family_member_id.eq.${myId},caregiver_member_id.eq.${myId}`),
        ]);

        if (memErr) throw memErr;

        // Caregiver rate per member — caregiver cards show role ·
        // neighborhood · rate, never a looking-for line (round 3).
        // Build #3: the rate carries the basis she stated for it.
        //
        // Village rates (2026-12-03): the read goes through
        // get_caregiver_profile_facts — the same door MemberProfile
        // uses — because caregiver_profiles is own-row-only under
        // RLS, so the old direct select silently returned nothing
        // for every other member and only a caregiver's OWN rate
        // ever loaded here. One call per caregiver connection, all
        // in parallel; a failed call just leaves that row without
        // a rate, exactly as the list renders without facts.
        const rateById = new Map<string, number>();
        const basisById = new Map<string, number | null>();
        const caregiverIds = (members || [])
          .filter(m => m.role === 'caregiver' || m.role === 'both')
          .map(m => m.id);
        await Promise.all(caregiverIds.map(async (id) => {
          try {
            const { data: facts, error: factsErr } = await supabase
              .rpc('get_caregiver_profile_facts', { p_member_id: id });
            if (factsErr || !facts) return;
            const f = facts as any;
            if (f.hourly_rate != null && f.hourly_rate !== '') {
              const rate = Number(f.hourly_rate);
              if (!Number.isNaN(rate)) rateById.set(id, rate);
            }
            const basis = f.rate_basis_children;
            basisById.set(id, (typeof basis === 'number' && Number.isInteger(basis) && basis >= 1 && basis <= 12) ? basis : null);
          } catch { /* caregiver facts are additive only */ }
        }));

        // Sit rank per connection: 0 = upcoming sit, 1 = past sit, 2 = none.
        const rank = new Map<string, number>();
        (sits || []).forEach(s => {
          const other = s.family_member_id === myId ? s.caregiver_member_id : s.family_member_id;
          if (!other) return;
          const r = (s.status === 'confirmed' || s.status === 'in_progress') ? 0 : 1;
          if (!rank.has(other) || r < (rank.get(other) as number)) rank.set(other, r);
        });

        // Batch 2 — trust facts for the cards. "Together" counts
        // finished care between the viewer and each connection:
        // completed rows from the query above, plus — guarded,
        // because its columns arrive with the batch-2 migration —
        // care that has ended inside its summary window. Totals
        // per caregiver come from get_caregiver_session_counts:
        // other families' sessions are not readable from here
        // (sits are participants-only), so the count is made at
        // the data layer and only the number travels.
        const togetherBooked = new Map<string, number>();
        const togetherCared = new Map<string, number>();
        const countTogether = (s: any) => {
          if (s.family_member_id === myId && s.caregiver_member_id) {
            togetherBooked.set(s.caregiver_member_id, (togetherBooked.get(s.caregiver_member_id) || 0) + 1);
          }
          if (s.caregiver_member_id === myId && s.family_member_id) {
            togetherCared.set(s.family_member_id, (togetherCared.get(s.family_member_id) || 0) + 1);
          }
        };
        (sits || []).forEach(s => { if (s.status === 'completed') countTogether(s); });
        try {
          const { data: endedRows, error: endedErr } = await supabase
            .from('sits')
            .select('family_member_id, caregiver_member_id, care_ended_at, arrived_at')
            .or(`family_member_id.eq.${myId},caregiver_member_id.eq.${myId}`)
            .not('care_ended_at', 'is', null)
            .neq('status', 'completed');
          if (!endedErr) {
            (endedRows || []).forEach(s => { if (s.arrived_at) countTogether(s); });
          }
        } catch { /* pre-migration database: completed rows already counted */ }
        const totalsById = new Map<string, number>();
        try {
          const { data: counts, error: countsErr } = await supabase
            .rpc('get_caregiver_session_counts', { p_member_ids: connectedIds });
          if (!countsErr && counts) {
            for (const [k, v] of Object.entries(counts as Record<string, number>)) {
              totalsById.set(k, Number(v));
            }
          }
        } catch { /* pre-migration database: totals simply omit */ }

        // Test accounts never surface to real members (build #22).
        const realMembers = (members || []).filter(m => !m.is_test);
        const withRates = realMembers.map(m => ({
          ...m,
          cgRate: rateById.get(m.id) ?? null,
          cgRateBasis: basisById.get(m.id) ?? null,
          sessionsTotal: totalsById.get(m.id) ?? 0,
          sessionsTogetherBooked: togetherBooked.get(m.id) ?? 0,
          sessionsTogetherCared: togetherCared.get(m.id) ?? 0,
        }));
        const sorted = [...withRates].sort((a, b) => {
          const ra = rank.get(a.id) ?? 2;
          const rb = rank.get(b.id) ?? 2;
          if (ra !== rb) return ra - rb;
          return (a.first_name || '').localeCompare(b.first_name || '');
        });
        setConnections(sorted);
      } catch (err) {
        console.error('Error fetching connections:', err);
      } finally {
        setLoading(false);
      }
    }

    fetchConnections();
  }, [viewer?.member?.id]);

  // Navigation pilot: search lives HERE now, not behind a header
  // icon. It filters the village already on this page by name — the
  // same people the old header search modal found (your connections),
  // without the modal round-trip.
  const query = searchQuery.trim().toLowerCase();
  const visibleConnections = query
    ? connections.filter(m => `${m.first_name || ''} ${m.last_name || ''}`.toLowerCase().includes(query))
    : connections;

  // Section order follows the viewer's seat (2026-11-30 feedback):
  // a parent sees Family first, then Caregivers, then Friends.
  // A caregiver sees Families (the parents they work for) first,
  // then fellow Caregivers, then Family. Chunk 2 slimmed Family
  // down from the big coral band to a one-row strip (avatars +
  // names) that expands to the full coral cards on tap.
  const familyGroup = {
    key: 'family', heading: 'Family', band: true,
    tint: 'bg-[#FFF1EA] border-[#F8C3B3]',
    members: visibleConnections.filter(m => m.role === 'family'),
  };
  const caregiverGroup = {
    key: 'caregivers', heading: 'Caregivers', band: false,
    tint: 'bg-[#E9F6F0] border-[#8bd7c7]',
    members: visibleConnections.filter(m => m.role === 'caregiver' || m.role === 'both'),
  };
  const folksGroup = {
    key: 'friends', band: false,
    // Build #22: the remaining group is named from the VIEWER's
    // seat — from a caregiver's chair these people are "Families",
    // not "Friends".
    heading: (viewer?.member?.role === 'caregiver' || viewer?.member?.role === 'both') ? 'Families' : 'Friends',
    tint: 'bg-white border-[#8bd7c7]/40',
    members: visibleConnections.filter(m => m.role !== 'caregiver' && m.role !== 'both' && m.role !== 'family'),
  };
  const villageGroups = viewer?.member?.role === 'caregiver'
    ? [folksGroup, caregiverGroup, familyGroup]
    : [familyGroup, caregiverGroup, folksGroup];

  if (viewerLoading || loading) {
    return (
      <div className="min-h-screen bg-[#FFFAF5] flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="w-8 h-8 text-[#1e6b4e] animate-spin" />
          <p className="text-sm text-[#1e6b4e] font-medium">Loading your village...</p>
        </div>
      </div>
    );
  }

  return (
    // My Village pilot follow-up: no min-h-screen of its own — the app
    // layout already stretches to the viewport, and the old one stacked
    // on top of it, leaving a dead empty band under the last section
    // (same fix the Home pilot applied to the dashboards).
    <div style={{ background: HOME_PAGE_BACKGROUND }}>
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8" style={{ fontFamily: 'Comfortaa, sans-serif' }}>

        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-bold text-[#1e6b4e] mb-1">My Village</h1>
            <p className="text-sm text-[#546E5C]">
              {connections.length} trusted {connections.length === 1 ? 'member' : 'members'} in your village
            </p>
          </div>
          <Link
            to="/invite-friends"
            className="px-5 py-2.5 rounded-full bg-[#1e6b4e] text-white text-sm font-semibold hover:bg-[#155a3e] transition-colors flex items-center gap-2 shadow-[0_6px_16px_rgba(30,107,78,0.28)] self-start"
          >
            <UserPlus className="w-4 h-4" />
            Invite Friends
          </Link>
        </div>

        {/* Search your village — moved here from the header
            (navigation pilot): this is where searching for people
            actually happens. Filters the sections below by name.
            Rows pass (2026-12-03): the search is STICKY, docked
            directly under the fixed app header (top-16 = its
            measured 64px) — with a dozen-plus people in the
            village, the Facebook friends-list pattern keeps the
            search in reach while the list scrolls under it. The
            warm-white wash keeps rows from showing through as
            they pass beneath. */}
        <div className="sticky top-16 z-30 -mx-4 px-4 sm:-mx-6 sm:px-6 py-2 mb-4 bg-[#FFFAF5]/95 backdrop-blur-sm">
          <div className="relative">
            <Search className="w-4.5 h-4.5 absolute left-4 top-1/2 -translate-y-1/2 text-[#1e6b4e] pointer-events-none" style={{ width: 18, height: 18 }} />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search your village by name..."
              aria-label="Search your village by name"
              className="w-full pl-11 pr-4 py-3 rounded-full bg-white border border-[#546E5C] focus:border-[#1e6b4e] focus:outline-none text-sm text-[#2F3E34] placeholder:text-[#546E5C]/70 shadow-sm"
              // paddingLeft inline on purpose: a global input rule in
              // the legacy stylesheet overrides the pl-11 utility and
              // crowded the search icon (found in the pilot screenshot
              // pass, measured at 16px instead of 44px).
              style={{ fontFamily: 'Inter, sans-serif', paddingLeft: 44 }}
            />
          </div>
        </div>

        {/* Invite — how the village grows */}
        <div className="mb-8">
          <InvitePrompt compact />
        </div>

        {/* Connections — grouped in three sections, ordered by the
            viewer's seat (see villageGroups above): Family sits in
            its own coral band with white rows so household reads
            differently from everyone else at a glance; Caregivers
            get mint-tinted rows; Friends/Families plain white.
            Each section previews at most six people with a
            "Show all" expander in place, so the page never becomes
            an endless scroll as the village grows. Sit-aware sort
            applies within each section. */}
        {visibleConnections.length > 0 ? (
          <>
            {villageGroups.filter(g => g.members.length > 0).map(group => {
              // While searching, every match shows — the preview cap
              // would hide the very person being searched for.
              const expanded = !!query || expandedSections.has(group.key);
              const visibleMembers = expanded ? group.members : group.members.slice(0, SECTION_PREVIEW_COUNT);
              // Chunk 2: Family is a slim one-row strip by default —
              // the big coral band was too much (Breada, 2026-11-30).
              // Tapping it expands to the full rows below.
              if (group.key === 'family' && !familyExpanded && !query) {
                return (
                  <button
                    key={group.key}
                    type="button"
                    onClick={() => setFamilyExpanded(true)}
                    aria-expanded={false}
                    className="mb-8 w-full flex items-center gap-3 rounded-full border border-[#F8C3B3] bg-[#F8C3B3]/15 px-4 py-2.5 text-left hover:bg-[#F8C3B3]/25 transition-colors"
                  >
                    <span className="text-[11px] font-bold uppercase tracking-wide text-[#17573F] shrink-0" style={{ fontFamily: 'Inter, sans-serif' }}>Family</span>
                    <span className="flex items-center gap-2 flex-wrap min-w-0">
                      {group.members.map((member) => (
                        <span key={member.id} className="flex items-center gap-1.5">
                          <span className="w-7 h-7 rounded-full overflow-hidden flex items-center justify-center shrink-0" style={{ border: '2px solid #F8C3B3', background: '#d8f5e5' }}>
                            {member.avatar_url ? (
                              <img src={member.avatar_url} alt="" className="w-full h-full object-cover" />
                            ) : (
                              <span className="text-[11px] font-bold text-[#1e6b4e]">{(member.first_name || '?').charAt(0)}</span>
                            )}
                          </span>
                          <span className="text-[13px] font-semibold text-[#234434]">{memberLabel(member)}</span>
                        </span>
                      ))}
                    </span>
                    <span className="ml-auto text-[11px] font-bold text-[#1e6b4e] shrink-0" style={{ fontFamily: 'Inter, sans-serif' }}>Details</span>
                  </button>
                );
              }
              return (
              <div
                key={group.key}
                className={group.band
                  ? 'mb-8 rounded-[28px] border border-[#F8C3B3] bg-[#F8C3B3]/15 px-3 py-4 sm:px-4'
                  : 'mb-8'}
              >
                <SectionHeading>{group.heading}</SectionHeading>
                {/* Row layout (2026-12-03): the village is a people
                    directory, and people directories use rows, not
                    cards — Facebook's friends list, LinkedIn's My
                    Network, WhatsApp's chat list. One row per person:
                    avatar left; the name whole on its own line (it
                    wraps, it never truncates); one quiet meta line;
                    the trust facts as an inline LinkedIn-style line
                    under it; Message on the right. The person half
                    of the row is the profile link, so the cards'
                    separate View Profile button is gone — tapping
                    the person opens their profile, where the rich
                    card layout still lives. Rows replaced the
                    PR #57 card grid on Breada's direction after she
                    saw it live: cards roomy enough to hold
                    everything made the page a stack of billboards,
                    and a growing village scrolled forever. Family
                    rows sit white inside the coral band so the band
                    still reads as household at a glance. */}
                <div className="flex flex-col gap-2.5">
                  {visibleMembers.map((member) => {
              const displayName = memberLabel(member);
              const roleLabel = member.role === 'caregiver' ? 'Caregiver' : member.role === 'both' ? 'Parent & Caregiver' : member.role === 'family' ? 'Family' : 'Parent';
              const looking = lookingForLabel(member);

              return (
                <div
                  key={member.id}
                  className={`${group.key === 'family' ? 'bg-white border-[#F8C3B3]' : group.tint} relative rounded-[20px] border shadow-[0_2px_10px_rgba(30,107,78,0.06)] px-3 py-3`}
                >
                  {/* The person half of the row is one link to
                      their profile: avatar + name on the top line,
                      meta and trust lines running the row's full
                      width underneath (indented past the avatar).
                      The Message button is absolutely placed on
                      the name line instead of sitting in the flow
                      beside the text — in the flow it taxed every
                      line below it ~115px, and Maria Fernanda's
                      facts wrapped in a ~130px column and the
                      rows came out card-tall. The name line keeps
                      a right reserve so a long name wraps before
                      it can ever reach the button. min-w-0 +
                      break-words is the no-truncation contract. */}
                  <Link
                    to={`/member/${member.id}`}
                    className="block"
                  >
                    <div className="flex items-center gap-3 pr-[118px]">
                    <div className="w-12 h-12 rounded-full shrink-0 overflow-hidden flex items-center justify-center" style={{ border: '2px solid #8BD7C7' }}>
                      {member.avatar_url ? (
                        <img src={member.avatar_url} alt={displayName} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full bg-[#d8f5e5] flex items-center justify-center">
                          <span className="text-lg font-bold text-[#1e6b4e]">{(member.first_name || '?').charAt(0)}</span>
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      {/* Name first, whole, with the role chip
                          flowing beside it when it fits and below
                          it when it doesn't. */}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="text-base font-bold text-[#1e6b4e] leading-snug break-words">{displayName}</h3>
                        <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${member.role === 'caregiver'
                          ? 'bg-[#F8C3B3]/50 text-[#17573F]'
                          : 'bg-[#e8f5f0] text-[#17573F]'
                          }`}>
                          {roleLabel}
                        </span>
                      </div>
                    </div>
                    </div>

                  <div className="mt-1.5 space-y-1 pl-[60px]" style={{ fontFamily: 'Inter, sans-serif' }}>
                    {/* One quiet line: where she is · what she
                        charges (or, for a parent, what she's
                        looking for). */}
                    {((member.neighborhood && member.privacy_show_location)
                      || (member.role === 'caregiver' || member.role === 'both' ? member.cgRate != null : !!looking)) && (
                      <p className="m-0 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] leading-snug text-[#546E5C]">
                        {member.neighborhood && member.privacy_show_location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-[#1e6b4e]" />
                            {member.neighborhood}
                          </span>
                        )}
                        {member.neighborhood && member.privacy_show_location
                          && (member.role === 'caregiver' || member.role === 'both' ? member.cgRate != null : !!looking)
                          && <span aria-hidden="true">·</span>}
                        {(member.role === 'caregiver' || member.role === 'both')
                          ? (member.cgRate != null && <span>{rateWithBasisText(member.cgRate, member.cgRateBasis)}</span>)
                          : (looking && <span>{looking}</span>)}
                      </p>
                    )}
                    {/* Batch 2 — trust facts, presentation only:
                        her finished-session count reads as a small
                        stat, and the viewer's own history with her
                        becomes an inline line under the meta line —
                        LinkedIn's "X mutual connections" position,
                        since the rows pass. Same counts, same
                        viewer-only scope. */}
                    {(member.role === 'caregiver' || member.role === 'both') && member.sessionsTotal > 0 && (
                      <p className="m-0 text-xs text-[#546E5C]">
                        <span className="text-[15px] font-bold text-[#1e6b4e]" style={{ fontFamily: 'Comfortaa, sans-serif' }}>{member.sessionsTotal}</span>
                        {' '}care session{member.sessionsTotal !== 1 ? 's' : ''}
                      </p>
                    )}
                    {member.sessionsTogetherBooked > 0 && (
                      <p className="m-0 flex items-start gap-1.5 text-xs font-semibold leading-snug text-[#17573F]">
                        <Check className="w-3.5 h-3.5 shrink-0 mt-[1px] text-[#1e6b4e]" />
                        <span>You&rsquo;ve booked {member.first_name} · {member.sessionsTogetherBooked} care session{member.sessionsTogetherBooked !== 1 ? 's' : ''}</span>
                      </p>
                    )}
                    {member.sessionsTogetherCared > 0 && (
                      <p className="m-0 flex items-start gap-1.5 text-xs font-semibold leading-snug text-[#17573F]">
                        <Check className="w-3.5 h-3.5 shrink-0 mt-[1px] text-[#1e6b4e]" />
                        <span>You&rsquo;ve cared for them · {member.sessionsTogetherCared} care session{member.sessionsTogetherCared !== 1 ? 's' : ''}</span>
                      </p>
                    )}
                  </div>
                  </Link>

                  {/* Right-side action: Message, pinned to the
                      name line at the row's top-right, outside the
                      profile link — nothing the person half
                      renders can ever push it off the row (the
                      cards' overflow, fixed by structure rather
                      than by width). */}
                  <Link
                    to={`/messages?to=${member.id}`}
                    className="absolute right-3 top-5 py-2 px-3.5 rounded-full bg-[#1e6b4e] text-white text-xs font-bold whitespace-nowrap hover:bg-[#174f3a] transition-colors flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                    Message
                  </Link>
                </div>
              );
                  })}
                </div>
                {group.members.length > SECTION_PREVIEW_COUNT && (
                  <button
                    type="button"
                    onClick={() => toggleSection(group.key)}
                    aria-expanded={expanded}
                    className="mt-4 mx-auto block px-5 py-2 rounded-full bg-white border border-[#8bd7c7] text-xs font-bold text-[#1e6b4e] hover:bg-[#e8f5f0] transition-colors"
                    style={{ fontFamily: 'Inter, sans-serif' }}
                  >
                    {expanded ? 'Show fewer' : `Show all ${group.members.length}`}
                  </button>
                )}
                {group.key === 'family' && familyExpanded && !query && (
                  <button
                    type="button"
                    onClick={() => setFamilyExpanded(false)}
                    aria-expanded={true}
                    className="mt-4 mx-auto block px-5 py-2 rounded-full bg-white border border-[#F8C3B3] text-xs font-bold text-[#1e6b4e] hover:bg-[#FFF1EA] transition-colors"
                    style={{ fontFamily: 'Inter, sans-serif' }}
                  >
                    Collapse family
                  </button>
                )}
              </div>
              );
            })}
          </>
        ) : query ? (
          /* Search with no matches in the village */
          <div className={`${PEACH_CARD_CLASS} p-12 text-center`}>
            <div className="flex justify-center mb-4">
              <EmptyPear src="/opeari-explore.webp" width={128} />
            </div>
            <h3 className="font-semibold text-[#1e6b4e] mb-2 text-lg">No one matches &ldquo;{searchQuery.trim()}&rdquo;</h3>
            <p className="text-sm text-[#546E5C] mb-6 max-w-md mx-auto">
              Search only covers the people already in your village. Someone new joins by invitation.
            </p>
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="px-6 py-2.5 rounded-full bg-[#1e6b4e] text-white text-sm font-semibold hover:bg-[#155a3e] transition-colors inline-block"
            >
              Clear search
            </button>
          </div>
        ) : (
          /* Empty State */
          <div className={`${PEACH_CARD_CLASS} p-12 text-center`}>
            <div className="flex justify-center mb-4">
              <EmptyPear src="/opeari-waitlist.webp" width={128} />
            </div>
            <h3 className="font-semibold text-[#1e6b4e] mb-2 text-lg">No connections yet</h3>
            <p className="text-sm text-[#546E5C] mb-6 max-w-md mx-auto">
              Start building your village by inviting the sitters and friends you already trust.
            </p>
            <Link
              to="/invite-friends"
              className="px-6 py-2.5 rounded-full bg-[#1e6b4e] text-white text-sm font-semibold hover:bg-[#155a3e] transition-colors inline-block"
            >
              Invite Friends
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
