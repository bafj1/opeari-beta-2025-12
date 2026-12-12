import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { INITIAL_DATA, type OnboardingData } from './OnboardingTypes';
import { ARRANGEMENT_EXTRAS, arrangementTypesFrom, isPhone, isZip, mergeLegacy, normalizePhone, onboardingCareColumns, onboardingCareSeed, onboardingExploreColumns, onboardingExploreSeed, sanitizeOnboardingDraft } from '../../lib/onboardingModel';
import { lookupZip } from '../../lib/zipLookup';
import { ensureMemberRow } from '../../lib/auth/ensureMemberRow';

// Minimal onboarding (2026-12-10 rebuild, Breada-approved).
// Confirm what approval already knows, ask only fields with real
// readers, "set up later" on every screen. Role comes from the
// approved member row and is NOT flippable in this wizard (the
// pre-existing members_update_own RLS and the Settings "I Am A"
// picker still allow a self-flip outside it — flagged in the PR,
// not silently locked here, because a trigger would break that
// Settings surface without a product decision). A failed save marks
// nothing complete: database writes first, completion stamp last,
// no failsafe navigation. Consent behavior is untouched (the
// approval-time stamp is flagged for the legal lane in the PR).

export function useOnboarding() {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const [data, setData] = useState<OnboardingData>(INITIAL_DATA);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [roleUnknown, setRoleUnknown] = useState(false);
    const [roleBlocked, setRoleBlocked] = useState(false);
    const userId = useRef<string | null>(null);
    const seededServiceType = useRef<string | null>(null);
    const existingSchedule = useRef<any>(null);
    const profileReadFailed = useRef(false);
    const dualRole = useRef(false); // see onboardingCareSeed: ambiguous-side data never seeds or is overwritten
    const careUnknown = useRef(false); // member read failed: stored care/explore unknown, save writes neither
    const storedCare = useRef<{careTypes: string[]; explore: string[]; nannyShare: boolean}>({careTypes: [], explore: [], nannyShare: false});
    const loaded = useRef(false);
    // DB baseline for expecting (verifier 2026-12-11): expecting_updated_at
    // is stamped only when the answer changed vs the member row or the
    // member touched the expecting controls this session — an unrelated
    // Save & exit never makes a stale expecting state look fresh.
    const seededExpecting = useRef({ expecting: false, timing: '' });
    const expectingTouched = useRef(false);

    const total = data.intent === 'caregiver' ? 5 : 3;
    const [done, setDone] = useState<'complete'|'later'|null>(null);
    const seededCities = useRef<string[]>([]);
    const seededArrangements = useRef<string[]>([]);
    const rawStep = parseInt(searchParams.get('step') || '0', 10);
    const step = Number.isFinite(rawStep) ? Math.min(Math.max(rawStep, 0), total - 1) : 0;
    const setStep = (n: number) => { setSearchParams({ step: String(Math.min(Math.max(n, 0), total - 1)) }); window.scrollTo(0, 0); };

    useEffect(() => {
        (async () => {
            try {
                const { data: { session } } = await supabase.auth.getSession();
                if (!session) { setLoading(false); return; }
                const user = session.user; userId.current = user.id;
                const { data: member, error: memberErr } = await supabase.from('members').select('*').eq('id', user.id).maybeSingle();
                if (member?.onboarding_complete) { navigate('/village', { replace: true }); return; }

                // Waitlist seed by the approval link first, email as fallback.
                let wl: any = null; let wlErr: any = null;
                if (member?.waitlist_entry_id) {
                    const r = await supabase.from('waitlist').select('*').eq('id', member.waitlist_entry_id).maybeSingle();
                    wl = r.data; wlErr = r.error;
                } else if (user.email) {
                    const r = await supabase.from('waitlist').select('*').ilike('email', user.email).limit(1);
                    wl = r.data?.[0] || null; wlErr = r.error;
                }
                const role = member?.role === 'caregiver' || member?.role === 'nanny' ? 'caregiver'
                    : member?.role === 'family' || member?.role === 'parent' || member?.role === 'both' ? 'family'
                    : wl?.role === 'caregiver' ? 'caregiver' : wl?.role ? 'family' : null;
                // Role chips ONLY when there is truly no role: reads
                // succeeded, no member row, no waitlist role. An
                // approved member row with a missing/unrecognized
                // role, or a failed read, is never a chance to
                // self-declare — that goes to support instead.
                const blocked = !role && (!!memberErr || !!wlErr || !!member);
                setRoleBlocked(blocked); setRoleUnknown(!role && !blocked);
                existingSchedule.current = member?.schedule || null;
                seededExpecting.current = { expecting: !!member?.expecting,
                    timing: member?.expecting ? (member?.expecting_timing || '') : '' };

                let prof: any = null;
                if (role === 'caregiver') {
                    const r = await supabase.from('caregiver_profiles').select('*').eq('user_id', user.id).maybeSingle();
                    prof = r.data; profileReadFailed.current = !!r.error;
                    seededServiceType.current = prof?.service_type || null;
                }
                // A family journey with an existing caregiver profile
                // is dual too (Settings detects the same); existence
                // only — the profile itself is never read into, or
                // written from, the family journey.
                let hasCgProfile = !!prof;
                if (role !== 'caregiver') {
                    const r = await supabase.from('caregiver_profiles').select('user_id').eq('user_id', user.id).maybeSingle();
                    hasCgProfile = !!r.data;
                    // Fail closed (verifier 2026-12-11): a failed
                    // existence read is unknown, not "no profile" —
                    // onboardingCareSeed treats it as dual, so nothing
                    // ambiguous seeds and the shared column is safe.
                    profileReadFailed.current = !!r.error;
                }
                // Existing children are prefilled, never re-asked into
                // a duplicate. A failed read seeds none; the save's
                // own dedup read then fails loudly instead.
                let seedKids: OnboardingData['kids'] = [];
                if (role === 'family') {
                    const { data: kidRows } = await supabase.from('kids')
                        .select('id, first_name, name, birth_year, birth_month, birthday')
                        .eq('user_id', user.id).order('created_at');
                    seedKids = (kidRows || []).map((k: any) => ({
                        id: k.id, existing: true,
                        firstName: k.first_name || k.name || '',
                        birthYear: k.birth_year ? String(k.birth_year) : (k.birthday ? String(new Date(k.birthday).getFullYear()) : ''),
                        month: k.birth_month ? String(k.birth_month) : (k.birthday ? String(new Date(k.birthday).getMonth() + 1) : ''),
                    }));
                }
                seededCities.current = prof?.preferred_cities || [];
                seededArrangements.current = prof?.arrangement_types || [];
                // Dual-role guard (2026-12-11, onboardingCareSeed):
                // member 'both' maps to the family journey above, and
                // no ambiguous-side data (shared detail column,
                // care_types, waitlist service_interests) seeds it.
                // Stored details never erase ambiguous legacy for
                // single-role: careStateFrom unions and preserves.
                const seedCare = onboardingCareSeed({ role, member, waitlist: wl,
                    profile: role === 'caregiver' ? prof : (hasCgProfile ? {} : null),
                    profileReadFailed: profileReadFailed.current, memberReadFailed: !!memberErr });
                dualRole.current = seedCare.dual; careUnknown.current = seedCare.careUnknown;
                storedCare.current = { careTypes: member?.care_types || [],
                    explore: member?.explore_interests || [], nannyShare: !!member?.nanny_share_interest };
                const seed: OnboardingData = {
                    ...INITIAL_DATA,
                    intent: role,
                    firstName: member?.first_name || wl?.first_name || user.user_metadata?.first_name || '',
                    lastName: member?.last_name || wl?.last_name || user.user_metadata?.last_name || '',
                    email: user.email || '',
                    zipCode: member?.zip_code || wl?.zip_code || '',
                    phone: member?.phone || wl?.phone || '',
                    city: member?.city || lookupZip(member?.zip_code || wl?.zip_code)?.city || '',
                    neighborhood: member?.neighborhood_name || '',
                    locationDisplay: member?.privacy_show_location === false ? 'hidden' : (member?.location_display === 'neighborhood' && role !== 'caregiver' ? 'neighborhood' : 'city'),
                    careDetails: seedCare.details,
                    legacyPreserved: seedCare.preserved,
                    // Dual seeds no stored explore either (shared
                    // column, pet included) — see onboardingExploreSeed.
                    exploreInterests: onboardingExploreSeed({ dual: seedCare.dual, petExplore: seedCare.petExplore, member }),
                    travelMiles: prof?.max_travel_miles ?? null, travelFlexible: !!prof?.travel_flexible,
                    appearInSearch: !!member?.privacy_appear_in_search,
                    ageGroups: prof?.age_groups || [],
                    yearsExperience: prof?.years_experience ? String(prof.years_experience) : '',
                    bio: member?.bio || '',
                    hourlyRate: prof?.hourly_rate != null ? String(prof.hourly_rate) : '',
                    languages: prof?.languages?.length ? prof.languages : (member?.languages || []),
                    days: member?.availability_days || [],
                    blocks: member?.availability_blocks || [],
                    kids: seedKids, expecting: !!member?.expecting, expectingTiming: member?.expecting_timing || '',
                };
                // Refresh restore: the whole draft (arrays and booleans
                // included — the old restore dropped them), with role
                // always re-forced from the approved row. Care/explore
                // picks restore only under a matching _careContext
                // stamp (sanitizeOnboardingDraft): a pre-flip or
                // other-journey draft never reintroduces ambiguous
                // picks, and the DB seed stands instead.
                let next = seed;
                try {
                    const saved = localStorage.getItem(`opeari_onboarding_v3_${user.id}`);
                    if (saved) {
                        const draft = sanitizeOnboardingDraft(JSON.parse(saved), { dual: seedCare.dual, role,
                            seed: { careDetails: seed.careDetails, legacyPreserved: seed.legacyPreserved, exploreInterests: seed.exploreInterests } });
                        next = { ...seed, ...draft, intent: blocked ? null : (role ?? (draft.intent as OnboardingData['intent']) ?? null), email: seed.email } as OnboardingData;
                    }
                } catch { /* a bad draft never blocks the seed */ }
                setData(next);
                loaded.current = true;
                // Step bypass stays sane: later screens need the basics.
                if (step > 0 && !(next.firstName.trim() && isZip(next.zipCode) && next.city?.trim())) setSearchParams({ step: '0' });
            } finally { setLoading(false); }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (loaded.current && userId.current) {
            try { localStorage.setItem(`opeari_onboarding_v3_${userId.current}`, JSON.stringify({ ...data, _careContext: { dual: dualRole.current, intent: data.intent } })); } catch { /* private mode */ }
        }
    }, [data]);

    const updateData = (field: keyof OnboardingData, value: any) => {
        if (field === 'expecting' || field === 'expectingTiming') expectingTouched.current = true;
        setData(prev => (field === 'intent' && !roleUnknown ? prev : { ...prev, [field]: value }));
    };

    // Blank city can never finish; a typed phone must be the same
    // 10-digit US mobile the safety gate accepts (a partial,
    // extension or non-US number blocks Continue and is never
    // written over a good seeded one — set-up-later with invalid
    // basics writes no profile basics at all); "city and
    // neighborhood" needs an actual neighborhood.
    const basicsOk = !!(data.intent && data.firstName.trim() && isZip(data.zipCode) && data.city.trim()
        && (!data.phone.trim() || isPhone(data.phone))
        && (data.locationDisplay !== 'neighborhood' || data.neighborhood.trim()));

    async function persist(mode: 'complete' | 'later') {
        if (saving || !data.intent || roleBlocked) return;
        // A hand-edited ?step= (or basics invalidated after load)
        // can never finish with invalid basics.
        if (mode === 'complete' && !basicsOk) { setStep(0); return; }
        setSaving(true); setSaveError(null);
        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user?.email) throw new Error('no session');
            await ensureMemberRow();
            const caregiver = data.intent === 'caregiver';
            if (roleUnknown) {
                // The approval gate may have just created the row
                // WITH a role; a chip picked before that never
                // overwrites it.
                const { data: row, error: rowErr } = await supabase.from('members')
                    .select('role').eq('id', user.id).maybeSingle();
                if (rowErr) throw rowErr;
                const rowRole = row?.role === 'caregiver' || row?.role === 'nanny' ? 'caregiver'
                    : row?.role ? 'family' : null;
                if (rowRole && rowRole !== data.intent) throw new Error('role already set');
            }

            if (caregiver && profileReadFailed.current && mode === 'complete') throw new Error('profile read');
            if (caregiver && !profileReadFailed.current) {
                const rate = parseInt(String(data.hourlyRate).replace(/[^0-9]/g, ''), 10);
                // No silent loss, no guessing: details + any ambiguous
                // legacy the member kept. Unambiguous seeded values were
                // prefilled as cards, so deselecting a card really drops it.
                const legacy = mergeLegacy(data.careDetails, data.legacyPreserved || []);
                const { error } = await supabase.from('caregiver_profiles').upsert({
                    user_id: user.id,
                    service_interests: legacy,
                    // Stale service_type dies: kept only if still stated
                    // (pet_care only while pet interest is checked — the
                    // concierge supply signal), else the first stated
                    // service, else null.
                    service_type: (seededServiceType.current === 'pet_care' && data.exploreInterests.includes('pet_care') ? 'pet_care'
                        : seededServiceType.current && (legacy as string[]).includes(seededServiceType.current) ? seededServiceType.current
                        : legacy[0] || null),
                    preferred_cities: seededCities.current, // legacy Settings data, no longer asked or scored here
                    max_travel_miles: data.travelFlexible ? null : data.travelMiles, travel_flexible: !!data.travelFlexible, max_travel_unit: 'miles',
                    // One control per field: the care cards own the
                    // arrangement details (deselecting really drops);
                    // long-term/flexible extras ride along untouched
                    // here and are editable in Preferences.
                    arrangement_types: arrangementTypesFrom(data.careDetails,
                        seededArrangements.current.filter(x => (ARRANGEMENT_EXTRAS as readonly string[]).includes(x))),
                    age_groups: data.ageGroups,
                    years_experience: data.yearsExperience || null,
                    hourly_rate: Number.isFinite(rate) && rate > 0 ? rate : null,
                    languages: data.languages,
                    zip_code: isZip(data.zipCode) ? data.zipCode : null,
                }, { onConflict: 'user_id' });
                if (error) throw error;
            } else if (!caregiver) {
                const named = data.kids.filter(k => k.firstName.trim() && !k.existing);
                for (const k of data.kids.filter(x => x.existing && x.firstName.trim())) {
                    const { data: rows, error } = await supabase.from('kids').update({
                        first_name: k.firstName.trim(), // name untouched: it may carry a last name this screen never asked for
                        birth_year: k.birthYear ? parseInt(k.birthYear, 10) : null,
                        birth_month: k.month ? parseInt(k.month, 10) : null,
                    }).eq('id', k.id).eq('user_id', user.id).select('id');
                    if (error || !rows?.length) throw error || new Error('kid row');
                }
                if (named.length) {
                    const { data: existing, error: readErr } = await supabase.from('kids')
                        .select('first_name, birth_year').eq('user_id', user.id);
                    if (readErr) throw readErr;
                    const seen = new Set((existing || []).map(k => `${(k.first_name || '').trim().toLowerCase()}|${k.birth_year ?? ''}`));
                    const rows = named.map(k => ({
                        user_id: user.id, first_name: k.firstName.trim(), name: k.firstName.trim(),
                        birth_year: k.birthYear ? parseInt(k.birthYear, 10) : null,
                        birth_month: k.month ? parseInt(k.month, 10) : null,
                    })).filter(r => !seen.has(`${r.first_name.toLowerCase()}|${r.birth_year ?? ''}`));
                    if (rows.length) {
                        const { error } = await supabase.from('kids').insert(rows);
                        if (error) throw error;
                    }
                }
            }

            const stamp = new Date().toISOString();
            const memberPayload: Record<string, any> = mode === 'complete'
                ? { onboarding_complete: true, onboarding_skipped_at: null }
                : { onboarding_skipped_at: stamp };
            if (basicsOk || mode === 'complete') {
                Object.assign(memberPayload, {
                    first_name: data.firstName.trim(), last_name: data.lastName.trim(),
                    zip_code: data.zipCode.trim(),
                    phone: data.phone.trim() ? normalizePhone(data.phone) : null, // validated 10 digits, same helper as safety
                    city: data.city.trim() || null,
                    neighborhood_name: caregiver ? null : (data.neighborhood.trim() || null),
                    location_display: !caregiver && data.locationDisplay === 'neighborhood' ? 'neighborhood' : 'city',
                    privacy_show_location: data.locationDisplay !== 'hidden',
                    // Existing readers show members.neighborhood, so it
                    // carries ONLY the chosen display label.
                    neighborhood: caregiver ? (data.city.trim() || null)
                        : (data.locationDisplay === 'neighborhood' && data.neighborhood.trim()
                            ? (data.city.trim() ? `${data.neighborhood.trim()}, ${data.city.trim()}` : data.neighborhood.trim())
                            : (data.city.trim() || null)),
                    ...onboardingCareColumns({ dual: dualRole.current, caregiver, details: data.careDetails, preserved: data.legacyPreserved || [],
                        storedCareTypes: storedCare.current.careTypes, careUnknown: careUnknown.current }),
                    ...onboardingExploreColumns({ dual: dualRole.current, explore: data.exploreInterests,
                        storedExplore: storedCare.current.explore, storedNannyShare: storedCare.current.nannyShare, careUnknown: careUnknown.current }),
                    ...(caregiver
                        ? { bio: data.bio.trim() || null, languages: data.languages,
                            availability_days: data.days, availability_blocks: data.blocks,
                            schedule: { ...(existingSchedule.current && typeof existingSchedule.current === 'object' ? existingSchedule.current : {}), days: data.days, flexible: false }, schedule_flexible: false, privacy_appear_in_search: data.appearInSearch }
                        : { // care_types rides in onboardingCareColumns above
                            // Same columns/editor as Settings KidsPanel; console reads them.
                            // Omitted entirely when unchanged and untouched, so the
                            // stored stamp (and its 12-month staleness flag) survives.
                            ...(expectingTouched.current
                                || !!data.expecting !== seededExpecting.current.expecting
                                || (data.expecting ? (data.expectingTiming || '') : '') !== seededExpecting.current.timing
                                ? { expecting: !!data.expecting,
                                    expecting_timing: data.expecting ? (data.expectingTiming || null) : null,
                                    expecting_updated_at: stamp }
                                : {}) }),
                });
            }
            // Role is approval's; written only when no approved row named one.
            if (roleUnknown) memberPayload.role = data.intent;
            const { data: memberRows, error: memberError } = await supabase.from('members')
                .update(memberPayload).eq('id', user.id).select('id');
            // A 0-row update is a failed save, not a completion.
            if (memberError || !memberRows?.length) throw memberError || new Error('member row');

            const { error: metaError } = await supabase.auth.updateUser({ data: mode === 'complete'
                ? { intent: data.intent, onboarding_complete: true, onboarding_skipped_at: null }
                : { intent: data.intent, onboarding_skipped_at: stamp } });
            if (metaError && mode === 'later') throw metaError;
            // Set-up-later KEEPS the on-device draft (invalid basics
            // included) so the home resume card returns to real work;
            // only completion clears it.
            if (mode === 'complete') { try { localStorage.removeItem(`opeari_onboarding_v3_${user.id}`); } catch { /* ignore */ } }
            setDone(mode); // finish / saved-for-later screen, then the member chooses
        } catch (err) {
            console.error('Onboarding save failed:', err);
            setSaveError('failed');
        } finally { setSaving(false); }
    }

    return {
        step, total, data, loading, saving, saveError, roleUnknown, roleBlocked, basicsOk, done,
        updateData, setStep,
        nextStep: () => setStep(step + 1), prevStep: () => setStep(step - 1),
        handleFinish: () => persist('complete'), handleLater: () => persist('later'),
    };
}
