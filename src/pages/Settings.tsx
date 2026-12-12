import { useState, useEffect, useRef } from 'react';
import { useSearchParams, useLocation } from 'react-router-dom';
import { ChevronDown, Check } from 'lucide-react';
import { useViewer } from '../hooks/useViewer';
import { supabase } from '../lib/supabase';
import { strings, useLang } from '../lib/i18n';

import { Helmet } from 'react-helmet-async';
import SettingsLayout from '../components/Settings/SettingsLayout';
import ProfilePanel from '../components/Settings/ProfilePanel';
import PreferencesPanel from '../components/Settings/PreferencesPanel';

import AccountPanel from '../components/Settings/AccountPanel';
import PastSits from '../components/sits/PastSits';
import SafetyVerificationPanel from '../components/Settings/SafetyVerificationPanel';
import KidsPanel from '../components/Settings/KidsPanel';
import HomeDetailsPanel from '../components/Settings/HomeDetailsPanel';
import NotificationsPanel from '../components/Settings/NotificationsPanel';
// MatchingPreferencesPanel is parked with the Discover feed (hidden in v1) — file kept in the codebase.
import SchedulePanel from '../components/Settings/SchedulePanel';
// VillageNetworkPanel removed from sidebar — kept in codebase for future use
import PrivacyPanel from '../components/Settings/PrivacyPanel';
import FeedbackPanel from '../components/Settings/FeedbackPanel';
import ReviewsPanel from '../components/Settings/ReviewsPanel';
import { GroupBandHeading } from '../components/Dashboard/homeChrome';
import { certificationNameOf } from '../lib/certifications';
import { isPhone, normalizePhone } from '../lib/onboardingModel';

export default function Settings() {
  const { viewer, refresh } = useViewer();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const activeTab = searchParams.get('tab') || 'profile';
  const lang = useLang();
  const S = strings(lang).settings;

  // Autosave plumbing (front-end batch 1, 2026-12-02) — declared
  // here, used by the hydration effect below and the autosave
  // effect after handleSave. stableSig is a key-sorted JSON form so
  // two states with identical values compare equal.
  const stableSig = (v: any): string => {
    if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? '';
    if (Array.isArray(v)) return '[' + v.map(stableSig).join(',') + ']';
    return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stableSig((v as any)[k])).join(',') + '}';
  };
  const hydratedRef = useRef(false);
  const lastSavedSigRef = useRef('');
  const savingRef = useRef(false);
  // The Caregiver Details section inside ProfilePanel keeps its own
  // field state and registers its saver here (lifted from the panel,
  // front-end batch 1) so an autosave persists the same union the
  // panel's manual Save Profile submit does.
  const caregiverSaverRef = useRef<(() => Promise<void>) | null>(null);

  // Handle hash-based navigation (Deep Links)
  useEffect(() => {
    const hash = location.hash.replace('#', '');
    if (hash) {
      const panelMap: Record<string, string> = {
        'profile': 'profile',
        'schedule': 'schedule',
        'notifications': 'notifications',
        'account': 'account',

        'reviews': 'reviews',
        'safety': 'safety',
        'privacy': 'privacy',
        'feedback': 'feedback',
      };
      const tab = panelMap[hash];
      if (tab) {
        setSearchParams({ tab });
      }
    }
  }, [location.hash, setSearchParams]);

  // Form State
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  // Save toast (front-end batch 1): the success banner renders at
  // the top of the page — on the mobile stack that is off-screen
  // from the section being edited, so saves felt silent. The toast
  // is fixed to the viewport and confirms every save in place.
  const [toast, setToast] = useState<null | 'saving' | 'saved' | 'error'>(null);
  const [formData, setFormData] = useState<any>({});
  const formDataRef = useRef<any>({});
  useEffect(() => {
    formDataRef.current = formData;
  }, [formData]);

  // Initialize form data when viewer loads or refreshes
  useEffect(() => {
    if (viewer?.member) {
      const initialFormData: any = {
        // Profile (Members)
        first_name: viewer.member.first_name || '',
        last_name: viewer.member.last_name || '',
        // Profile pilot: the "goes by" name. viewer.member has no
        // preferred_name until migration 20261129001500 ships, so
        // this initializes empty today. It is deliberately NOT in
        // dbSafeFields below: writing a column the live DB does not
        // have yet would fail the whole profile save. Add it to
        // dbSafeFields when the migration is applied.
        preferred_name: viewer.member.preferred_name || '',
        avatar_url: viewer.member.avatar_url || '',
        phone: viewer.member.phone || '',
        zip_code: viewer.member.zip_code || '',
        bio: viewer.member.bio || '',
        neighborhood: viewer.member.neighborhood || '',
        languages: viewer.member.languages || [], // Array
        instagram_handle: viewer.member.instagram_handle || '',
        linkedin_handle: viewer.member.linkedin_url
          ? viewer.member.linkedin_url.replace(/https?:\/\/(www\.)?linkedin\.com\/in\//, '')
          : '',
        facebook_handle: viewer.member.facebook_url
          ? viewer.member.facebook_url.replace(/https?:\/\/(www\.)?facebook\.com\//, '')
          : '',
        // NEW fields (Phase 9A)
        role: viewer.member.role || 'parent',
        comfortable_with_pets: viewer.member.comfortable_with_pets || false,
        smoke_free_required: viewer.member.smoke_free_required || false,
        willing_to_travel: viewer.member.willing_to_travel || false,
        has_transportation: viewer.member.has_transportation || false,
        available_overnight: viewer.member.available_overnight || false,
        emergency_contact_name: viewer.member.emergency_contact_name || '',
        emergency_contact_phone: viewer.member.emergency_contact_phone || '',
        emergency_contact_relationship: viewer.member.emergency_contact_relationship || '',
        // Second emergency contact (wave 2). The columns arrive
        // with migration 20261201000100, so they are deliberately
        // NOT in dbSafeFields and NOT read off viewer.member (whose
        // select does not include them): a guarded fetch below
        // populates them, and handleSave writes them as a separate
        // best-effort update — a database without the columns yet
        // can never fail the main profile save (the preferred_name
        // pattern).
        // Contact 2 lives behind a guarded select (its columns
        // postdate the member row's) and is filled by the fetch
        // below — preserve the in-form values across this effect's
        // post-save re-runs, or a save would blank the fields and a
        // later save would write the blanks back over the stored
        // contact. (Pre-existing trap the new autosave would have
        // amplified; verifier round 2, 2026-12-02.)
        emergency_contact_2_name: formDataRef.current?.emergency_contact_2_name || '',
        emergency_contact_2_phone: formDataRef.current?.emergency_contact_2_phone || '',
        emergency_contact_2_relationship: formDataRef.current?.emergency_contact_2_relationship || '',
        privacy_show_full_name: viewer.member.privacy_show_full_name ?? true,
        privacy_show_location: viewer.member.privacy_show_location ?? true,
        privacy_show_phone: viewer.member.privacy_show_phone ?? false,
        // Socials opt-in (fix bundle 2026-11-30): hidden by default.
        // The column arrives with migration 20261130000200, which
        // ships in this same bundle; until both land, this reads
        // undefined and initializes off.
        privacy_show_socials: viewer.member.privacy_show_socials ?? false,
        privacy_appear_in_search: viewer.member.privacy_appear_in_search ?? false,

        // Village Intent (Members - Shared)
        support_needed: viewer.member.support_needed || [],
        support_offered: viewer.member.support_offered || [],
        interests: viewer.member.interests || viewer.member.support_offered || [],
        support_notes: viewer.member.support_notes || '',
        schedule_notes: viewer.member.schedule_notes || '',
        village_prefs: viewer.member.village_prefs || {},

        // Schedules
        weekly_schedule: viewer.member.weekly_schedule || {},
        available_to_help_schedule: viewer.member.available_to_help_schedule || {},

        // Family Needs (Members)
        availability_days: viewer.member.availability_days || [],
        availability_blocks: viewer.member.availability_blocks || [],
        schedule_flexible: viewer.member.schedule_flexible || false,
        special_availability: viewer.member.special_availability || [],
        children_age_groups: viewer.member.children_age_groups || [],
        care_types: viewer.member.care_types || [],
        budget_tier: viewer.member.budget_tier || (viewer.member.budget_tiers?.[0] || ''),
        transportation_required: viewer.member.transportation_required || false,
        require_identity_verified: viewer.member.require_identity_verified || false,
        require_background_verified: viewer.member.require_background_verified || false,
        language_requirement: viewer.member.language_requirement || 'nice_to_have',

        // New Fields for Matching/Notifications
        notification_prefs: viewer.member.notification_prefs || {},
        timezone: viewer.member.timezone || 'PT',
        // Matching Prefs (Single JSONB column)
        matching_prefs: viewer.member.matching_prefs || {},

        max_distance: viewer.member.max_distance || 10,
        min_schedule_overlap: viewer.member.min_schedule_overlap || 50,
        dealbreakers: viewer.member.dealbreakers || {},
        discovery_settings: viewer.member.discovery_settings || {},
        vetting_status: viewer.member.vetting_status || 'none',


        // Caregiver Specific (Caregiver Profiles)
        ...(viewer.caregiverProfile ? {
          cg_role_type: viewer.caregiverProfile.role_type || '',
          cg_secondary_roles: viewer.caregiverProfile.secondary_roles || [],
          cg_years_experience: viewer.caregiverProfile.years_experience || '',
          cg_hourly_rate: viewer.caregiverProfile.hourly_rate || '',
          cg_rate_basis_children: viewer.caregiverProfile.rate_basis_children ?? null,
          cg_logistics: viewer.caregiverProfile.logistics || [],
          // Certs handled as array
          // Stored entries mix { name } objects and plain
          // strings — normalize through the one canonical reader
          // (a plain-string entry's .name is undefined, which the
          // save below would write back as a nameless entry).
          cg_certifications: viewer.caregiverProfile.certifications ? viewer.caregiverProfile.certifications.map((c: any) => certificationNameOf(c)).filter((n: string | null): n is string => !!n) : [],

          cg_availability_days: viewer.caregiverProfile.availability_days || [],
          cg_availability_blocks: viewer.caregiverProfile.availability_blocks || [],
          cg_transportation: viewer.caregiverProfile.transportation || 'none',
          // Languages handled as string for input, array for DB
          cg_languages: (viewer.caregiverProfile.languages || []).join(', '),
          cg_age_groups: viewer.caregiverProfile.age_groups || []
        } : {})
      };
      // Hydration is the autosave baseline: values that arrive from
      // the member row are "already saved" by definition.
      lastSavedSigRef.current = stableSig(initialFormData);
      hydratedRef.current = true;
      setFormData(initialFormData);
      setLoading(false);
    }
  }, [viewer]);

  // Second emergency contact (wave 2): populate from its own
  // guarded read once the member is known. Until migration
  // 20261201000100 lands the read errors and the fields simply stay
  // blank — the form never breaks on a column that is not there yet.
  useEffect(() => {
    const memberId = viewer?.member?.id;
    if (!memberId) return;
    let cancelled = false;
    (async () => {
      try {
        const { data, error } = await supabase
          .from('members')
          .select('emergency_contact_2_name, emergency_contact_2_phone, emergency_contact_2_relationship')
          .eq('id', memberId)
          .maybeSingle();
        if (cancelled || error || !data) return;
        const next = {
          ...formDataRef.current,
          emergency_contact_2_name: data.emergency_contact_2_name || '',
          emergency_contact_2_phone: data.emergency_contact_2_phone || '',
          emergency_contact_2_relationship: data.emergency_contact_2_relationship || '',
        };
        // Hydration, not an edit — move the autosave baseline with
        // it so the fetch doesn't trigger a save of the values it
        // just read. (Computed outside the state updater: writing
        // the baseline inside an updater could absorb a user edit
        // batched into the same update — verifier catch, 2026-12-02.)
        lastSavedSigRef.current = stableSig(next);
        setFormData(next);
      } catch { /* columns not live yet — fields stay blank */ }
    })();
    return () => { cancelled = true; };
  }, [viewer?.member?.id]);

  const handleSave = async (override?: any) => {
    // Prevent accidental overwrites by scoping updates to the section being viewed.
    if (!viewer) return;
    setSaving(true);
    setMessage(null);

    try {
      // Helper to clean languages string to array
      const parseLanguages = (str: string) =>
        str ? str.split(',').map(s => { const t = s.trim(); return t.charAt(0).toUpperCase() + t.slice(1).toLowerCase(); }).filter(Boolean) : [];

      const memberId = viewer.member.id;

      // Use override payload if provided, otherwise fall back to state
      const payload = { ...(override ?? formData) };

      // construct full URLs for social handles before saving
      payload.linkedin_url = payload.linkedin_handle
        ? `https://linkedin.com/in/${payload.linkedin_handle}`
        : null;

      payload.facebook_url = payload.facebook_handle
        ? `https://facebook.com/${payload.facebook_handle}`
        : null;

      const dbSafeFields = [
        'first_name',
        'last_name',
        'phone',
        // zip_code/neighborhood/care_types: PreferencesPanel owns them (2026-12-11)
        'languages', // CHANGED from languages_spoken to matches DB column
        'bio',
        'avatar_url',
        'role',
        'emergency_contact_name',
        'emergency_contact_phone',
        'emergency_contact_relationship',
        'weekly_schedule',
        'available_to_help_schedule',
        'notification_prefs',
        'timezone',
        'matching_prefs',
        'village_prefs',
        'support_offered',
        'interests',
        'support_needed',
        'support_notes',
        // Preference Fields (Added to dbSafeFields to ensure persistence)
        'comfortable_with_pets',
        'smoke_free_required',
        'willing_to_travel',
        'has_transportation',
        'available_overnight',
        'transportation_required',
        'children_age_groups', // Added Phase 9
        'children_count',
        'privacy_show_full_name',
        // privacy_show_location: PreferencesPanel owns location display (2026-12-11)
        'privacy_show_phone',
        // Ships together with migration 20261130000200 (same bundle):
        // the column must exist before this whitelist entry is live,
        // or profile saves fail on the missing column.
        'privacy_show_socials',
        'privacy_appear_in_search',
        // Social Fields
        'instagram_handle',
        'linkedin_url',
        'facebook_url',
      ];

      // Filter payload to only include fields that exist in DB
      const dataToSave: Record<string, any> = {};
      for (const field of dbSafeFields) {
        if (payload[field] !== undefined) {
          dataToSave[field] = payload[field];
        }
      }
      // A partial / extension / non-US phone never overwrites the
      // good one on file (autosave included): only the same
      // 10-digit US mobile the safety gate accepts is written.
      if ('phone' in dataToSave) {
        if (isPhone(String(dataToSave.phone || ''))) dataToSave.phone = normalizePhone(String(dataToSave.phone));
        else delete dataToSave.phone;
      }

      // 1. Update Member Profile
      const { error } = await supabase
        .from('members')
        .update(dataToSave)
        .eq('id', memberId);

      if (error) throw error;

      // 1b. Second emergency contact (wave 2) — a separate,
      // best-effort update, deliberately outside dbSafeFields: its
      // columns arrive with migration 20261201000100, and until
      // they land this write fails quietly instead of taking the
      // whole profile save down with it.
      try {
        const contact2: Record<string, any> = {};
        for (const field of ['emergency_contact_2_name', 'emergency_contact_2_phone', 'emergency_contact_2_relationship']) {
          if (payload[field] !== undefined) contact2[field] = payload[field] || null;
        }
        if (Object.keys(contact2).length > 0) {
          const { error: contact2Error } = await supabase
            .from('members')
            .update(contact2)
            .eq('id', memberId);
          if (contact2Error) console.warn('Second emergency contact not saved yet:', contact2Error.message);
        }
      } catch (contact2Err) {
        console.warn('Second emergency contact not saved yet:', contact2Err);
      }

      // 2. Update Caregiver Profile if applicable
      if (viewer.caregiverProfile) {
        const cgUpdates = {
          role_type: formData.cg_role_type,
          secondary_roles: formData.cg_secondary_roles,
          years_experience: formData.cg_years_experience,
          hourly_rate: formData.cg_hourly_rate ? parseInt(String(formData.cg_hourly_rate).replace(/[^0-9]/g, '')) : null,
          // Rate basis (Build #3, G-G): carried by the shared save
          // too, from the same form state, so the two Settings saves
          // can never write different bases (rate-basis pilot
          // follow-through). The picker itself lives in Caregiver
          // Details; this keeps the value intact when this save
          // fires.
          rate_basis_children: formData.cg_rate_basis_children != null && formData.cg_rate_basis_children !== ''
            ? Number(formData.cg_rate_basis_children)
            : null,
          logistics: formData.cg_logistics,
          // Certifications: Preserve existing 'verified' status
          certifications: formData.cg_certifications.map((name: string) => {
            const existing = viewer.caregiverProfile?.certifications?.find((c: any) => c.name === name);
            return existing ? existing : { name, verified: false };
          }),
          // availability_days/blocks are NOT written here (Dec 10
          // golden path): no control in this form edits them —
          // recurring availability lives on members.schedule /
          // availability_days (SchedulePanel) and the profile copy
          // is synced from there in the database. Writing the
          // hydrated values back could stamp a stale copy over a
          // schedule saved moments earlier.
          transportation: formData.cg_transportation,
          languages: parseLanguages(formData.cg_languages),
          age_groups: formData.cg_age_groups
        };

        // Filter out undefined
        const cleanCgUpdates = Object.fromEntries(
          Object.entries(cgUpdates).filter(([_, v]) => v !== undefined)
        );

        if (Object.keys(cleanCgUpdates).length > 0) {
          const { error: cgError } = await supabase
            .from('caregiver_profiles')
            .update(cleanCgUpdates)
            .eq('user_id', viewer.user?.id);

          if (cgError) throw cgError;
        }
      }

      // The values just written are the new autosave baseline.
      lastSavedSigRef.current = stableSig(override ?? formData);
      await refresh(); // Reload canonical data
      setMessage({ type: 'success', text: 'Settings saved successfully.' });

    } catch (err: any) {
      console.error('Save error:', err);
      setMessage({ type: 'error', text: 'Error saving settings. Please try again.' });
    } finally {
      setSaving(false);
    }
  };

  // ── Autosave + save toast (front-end batch 1, 2026-12-02) ─────
  // Before this batch, nothing in the shared Settings form saved
  // until the member found the one Save button at the bottom of a
  // long panel: toggles flipped local state only, and on the mobile
  // stack the success banner rendered at the top of the page,
  // off-screen from the section being edited — Breada's walk found
  // "no button or notifications that it gets saved." The shared
  // form now saves itself: a change that survives a 900ms quiet
  // window is written through the same handleSave, and the fixed
  // toast confirms each save where the member is looking. The
  // signature baseline (hydration + every successful save) keeps
  // the post-save refresh from retriggering a save of identical
  // values. The panels' Save buttons remain as a manual save.
  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;

  useEffect(() => {
    savingRef.current = saving;
  }, [saving]);

  useEffect(() => {
    if (!hydratedRef.current || loading) return;
    if (stableSig(formData) === lastSavedSigRef.current) return;
    // Wait out any in-flight save instead of dropping the change:
    // if a save is still running when the quiet window ends, check
    // again shortly until it lands, then save. (Verifier catch,
    // 2026-12-02: a change whose timer fired mid-save was silently
    // skipped and never re-armed.)
    let cancelled = false;
    let t = 0;
    const attempt = () => {
      if (cancelled) return;
      if (savingRef.current) {
        t = window.setTimeout(attempt, 600);
        return;
      }
      // A manual save may have landed the same values while this
      // attempt waited — don't save them twice. (Verifier round 2.)
      if (stableSig(formDataRef.current) === lastSavedSigRef.current) return;
      void (async () => {
        await handleSaveRef.current();
        // Mirror ProfilePanel's manual submit: the Caregiver
        // Details section registers its own saver, and a form save
        // persists the union of both — the toast never claims a
        // save the section's edits weren't part of.
        await caregiverSaverRef.current?.();
      })();
    };
    t = window.setTimeout(attempt, 900);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData, loading]);

  useEffect(() => {
    if (saving) setToast('saving');
  }, [saving]);

  useEffect(() => {
    if (!message) return;
    setToast(message.type === 'success' ? 'saved' : 'error');
    const t = window.setTimeout(
      () => setToast(null),
      message.type === 'success' ? 2600 : 4500
    );
    return () => window.clearTimeout(t);
  }, [message]);

  const saveToast = toast && (
    <div role="status" aria-live="polite" className="fixed left-1/2 bottom-6 z-[70] -translate-x-1/2 pointer-events-none">
      <div
        className={`flex items-center gap-2 px-4 py-2.5 rounded-full shadow-[0_10px_28px_rgba(30,107,78,0.35)] text-sm font-semibold text-white ${toast === 'error' ? 'bg-[#B3261E]' : 'bg-[#1E6B4E]'}`}
      >
        {toast === 'saved' && <Check className="w-4 h-4" aria-hidden="true" />}
        <span>{toast === 'saving' ? S.saving : toast === 'saved' ? S.saved : S.saveFailed}</span>
      </div>
    </div>
  );

  const handleTabChange = (tabId: string) => {
    setSearchParams({ tab: tabId });
    setMessage(null);
  };

  // Availability is a caregiver concept (round 3): parents don't have
  // a weekly availability to publish, so the section is hidden for
  // them entirely — nav item and panel alike.
  const isCaregiver = viewer?.member?.role === 'caregiver' || viewer?.member?.role === 'both' || !!viewer?.caregiverProfile;

  // Children and Home Details are family-side sections (front-end
  // batch 1, 2026-12-02): a PURE caregiver — role 'caregiver' with
  // no parent/family side, Carrie is the type case — no longer sees
  // them at all (nav, mobile stack, and panels alike); Breada's
  // walk found them confusing on a caretaker's Settings. Anyone
  // with a parent or family side, including 'both', keeps
  // everything. This narrows the earlier complete-for-everyone
  // section list for these two sections only, on her direction.
  const memberRole = viewer?.member?.role as string | undefined;
  // The role column and the roles array are both in the wild and
  // can disagree — judge membership by the UNION of the two, so a
  // parent recorded either way keeps the family sections.
  // (Verifier catch, 2026-12-02: role='parent' with
  // roles=['caregiver'] previously read as a pure caregiver.)
  const allRoles = new Set<string>([
    ...(Array.isArray(viewer?.member?.roles) ? viewer.member.roles : []),
    ...(memberRole ? [memberRole] : []),
  ]);
  const hasFamilySide = allRoles.has('parent') || allRoles.has('family') || allRoles.has('both');
  const hideFamilySections = !hasFamilySide && allRoles.has('caregiver');

  // Build #21 — mobile stack state (see the render branch below).
  // Declared with the other hooks, before any early return.
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 1023px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Settings pilot (2026-11-29): the stack is grouped the way the
  // More page and the desktop rail are grouped — Your account /
  // Your care / Notifications / Support — instead of one long flat
  // list of eleven sections. The chip row keeps the flat list (it is
  // a jump index, ordered to match the stack's reading order).
  const stackSections: { id: string; label: string }[] = [
    { id: 'profile', label: 'Profile' },
    { id: 'account', label: 'Account' },
    { id: 'privacy', label: 'Privacy' },
    ...(hideFamilySections ? [] : [
      { id: 'children', label: 'Children' },
      { id: 'home', label: 'Home Details' },
    ]),
    ...(isCaregiver ? [{ id: 'schedule', label: 'Availability' }] : []),
    { id: 'history', label: 'History' },
    { id: 'reviews', label: 'Endorsements' },
    { id: 'notifications', label: 'Notifications' },
    { id: 'safety', label: 'Safety' },
    { id: 'feedback', label: 'Feedback' },
  ];

  const stackGroups: { heading: string; ids: string[] }[] = [
    { heading: 'Your account', ids: ['profile', 'account', 'privacy'] },
    { heading: 'Your care', ids: ['children', 'home', 'schedule', 'history', 'reviews'] },
    { heading: 'Notifications', ids: ['notifications'] },
    { heading: 'Support', ids: ['safety', 'feedback'] },
  ];

  const [openSections, setOpenSections] = useState<Set<string>>(() => new Set([activeTab]));
  const [activeSection, setActiveSection] = useState<string>(activeTab);
  const scrolledToDeepLink = useRef(false);

  const scrollToSection = (id: string) => {
    setActiveSection(id);
    setOpenSections(prev => new Set(prev).add(id));
    // Wait a tick for the section body to render before scrolling.
    window.setTimeout(() => {
      document.getElementById(`settings-section-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 60);
  };

  const toggleSection = (id: string) => {
    setActiveSection(id);
    setOpenSections(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  // Deep links (?tab= / #section) land on the matching open section.
  useEffect(() => {
    if (!isMobile || loading || scrolledToDeepLink.current) return;
    if (activeTab && activeTab !== 'profile') {
      scrolledToDeepLink.current = true;
      scrollToSection(activeTab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMobile, loading, activeTab]);

  const renderPanel = () => panelFor(activeTab);

  const panelFor = (tabId: string) => {
    if (loading) return null; // Or a spinner

    switch (tabId) {
      case 'profile':
        return <><ProfilePanel formData={formData} setFormData={setFormData} saving={saving} onSave={handleSave} caregiverSaverRef={caregiverSaverRef} /><PreferencesPanel /></>;
      case 'children':
        // Pure caregivers never reach this panel (see
        // hideFamilySections) — a typed ?tab=children URL falls
        // back to Profile, the same guard the schedule case uses.
        return hideFamilySections
          ? <ProfilePanel formData={formData} setFormData={setFormData} saving={saving} onSave={handleSave} caregiverSaverRef={caregiverSaverRef} />
          : <KidsPanel />;
      case 'home':
        return hideFamilySections
          ? <ProfilePanel formData={formData} setFormData={setFormData} saving={saving} onSave={handleSave} caregiverSaverRef={caregiverSaverRef} />
          : <HomeDetailsPanel />;
      case 'schedule':
        return isCaregiver
          ? <SchedulePanel formData={formData} setFormData={setFormData} saving={saving} onSave={handleSave} />
          : <ProfilePanel formData={formData} setFormData={setFormData} saving={saving} onSave={handleSave} caregiverSaverRef={caregiverSaverRef} />;

      case 'notifications':
        return <NotificationsPanel formData={formData} setFormData={setFormData} saving={saving} onSave={handleSave} />;

      case 'account':
        return (
          <div className="space-y-6">
            <AccountPanel
              displayEmail={viewer?.user?.email || ''}
              displayPhone={formData.phone}
              onPhoneChange={(val) => setFormData({ ...formData, phone: val })}
              onSave={handleSave}
              saving={saving}
            />
            {/* Placeholder for future Security components */}
          </div>
        );

      case 'history':
        return <PastSits role={viewer?.member?.role === 'caregiver' ? 'caregiver' : 'family'} />;

      case 'reviews':
        return <ReviewsPanel />;

      case 'safety':
        return <SafetyVerificationPanel />;

      case 'privacy':
        return <PrivacyPanel formData={formData} setFormData={setFormData} saving={saving} onSave={handleSave} />;

      case 'feedback':
        return <FeedbackPanel />;

      default:
        return <ProfilePanel formData={formData} setFormData={setFormData} saving={saving} onSave={handleSave} caregiverSaverRef={caregiverSaverRef} />;
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-white">
        <div className="w-10 h-10 border-4 border-[#8bd7c7] border-t-[#1e6b4e] rounded-full animate-spin"></div>
      </div>
    );
  }

  if (!viewer) return null;

  // Build #21 — mobile stacked settings. On phones the tab model meant
  // scrolling past stacked section menus to reach anything. Mobile now
  // renders every section in one stack: collapsible, with a sticky
  // chip row (in SettingsLayout) that opens a section and jump-scrolls
  // to it. Desktop keeps the rail + single panel, unchanged.
  if (isMobile) {
    return (
      <>
        <Helmet>
          <title>Settings | Opeari</title>
        </Helmet>
        <SettingsLayout
          activeTab={activeTab}
          onTabChange={handleTabChange}
          hideSchedule={!isCaregiver}
          hideFamilySections={hideFamilySections}
          stackMode
          chips={stackSections}
          activeSection={activeSection}
          onChipTap={scrollToSection}
        >
          {message && (
            <div className={`mb-4 p-4 rounded-[20px] flex items-center gap-3 ${message.type === 'success' ? 'bg-green-50 text-green-800 border border-green-100' : 'bg-red-50 text-red-800 border border-red-100'}`}>
              <span className="font-semibold text-sm">{message.text}</span>
            </div>
          )}
          <div className="flex flex-col gap-7 pb-10">
            {stackGroups.map(group => {
              const groupSections = stackSections.filter(s => group.ids.includes(s.id));
              if (groupSections.length === 0) return null;
              return (
                <div key={group.heading} className="flex flex-col gap-3">
                  {/* Settings facelift (round 11): group headings are
                      the keepsake band, and the section shells take
                      the full keepsake card depth (24px radius, mint
                      border, the green-tinted shadow) instead of the
                      softer home-row treatment. */}
                  <GroupBandHeading>{group.heading}</GroupBandHeading>
                  {groupSections.map(section => {
                    const open = openSections.has(section.id);
                    return (
                      <section
                        key={section.id}
                        id={`settings-section-${section.id}`}
                        style={{ background: '#fff', borderRadius: 24, border: '1px solid #8BD7C7', boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)', scrollMarginTop: 76, overflow: 'hidden' }}
                      >
                        <button
                          type="button"
                          onClick={() => toggleSection(section.id)}
                          aria-expanded={open}
                          className="w-full flex items-center justify-between px-5 py-4 text-left"
                        >
                          <span className="font-comfortaa font-bold text-[#1e6b4e] text-[15px]">{section.label}</span>
                          <ChevronDown
                            className={`w-5 h-5 text-[#1e6b4e] transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
                            aria-hidden="true"
                          />
                        </button>
                        {open && (
                          <div className="px-2 pb-4 sm:px-3">
                            {panelFor(section.id)}
                          </div>
                        )}
                      </section>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </SettingsLayout>
        {saveToast}
      </>
    );
  }

  return (
    <>
      <Helmet>
        <title>Settings | Opeari</title>
      </Helmet>
      <SettingsLayout activeTab={activeTab} onTabChange={handleTabChange} hideSchedule={!isCaregiver} hideFamilySections={hideFamilySections}>
      {message && (
        <div className={`mb-6 p-4 rounded-[20px] flex items-center gap-3 animate-fade-in ${message.type === 'success' ? 'bg-green-50 text-green-800 border border-green-100' : 'bg-red-50 text-red-800 border border-red-100'}`}>
          <span className="font-semibold text-sm">{message.text}</span>
        </div>
      )}
      {renderPanel()}
      </SettingsLayout>
      {saveToast}
    </>
  );
}