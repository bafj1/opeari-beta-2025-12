import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { INITIAL_DATA, type OnboardingData } from './OnboardingTypes';
import { canonicalServices, isPhone, isZip, normalizePhone } from '../../lib/onboardingModel';
import { ensureMemberRow } from '../../lib/auth/ensureMemberRow';

// Minimal onboarding (2026-12-10 rebuild, Breada-approved).
// Confirm what approval already knows, ask only fields with real
// readers, "set up later" on every screen. Role comes from the
// approved member row and is NOT flippable here. A failed save marks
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
    const userId = useRef<string | null>(null);
    const seededServiceType = useRef<string | null>(null);
    const existingSchedule = useRef<any>(null);
    const loaded = useRef(false);

    const total = data.intent === 'caregiver' ? 4 : 3;
    const rawStep = parseInt(searchParams.get('step') || '0', 10);
    const step = Number.isFinite(rawStep) ? Math.min(Math.max(rawStep, 0), total - 1) : 0;
    const setStep = (n: number) => { setSearchParams({ step: String(Math.min(Math.max(n, 0), total - 1)) }); window.scrollTo(0, 0); };

    useEffect(() => {
        (async () => {
            try {
                const { data: { session } } = await supabase.auth.getSession();
                if (!session) { setLoading(false); return; }
                const user = session.user; userId.current = user.id;
                const { data: member } = await supabase.from('members').select('*').eq('id', user.id).maybeSingle();
                if (member?.onboarding_complete) { navigate('/village', { replace: true }); return; }

                // Waitlist seed by the approval link first, email as fallback.
                let wl: any = null;
                if (member?.waitlist_entry_id) {
                    wl = (await supabase.from('waitlist').select('*').eq('id', member.waitlist_entry_id).maybeSingle()).data;
                } else if (user.email) {
                    wl = (await supabase.from('waitlist').select('*').ilike('email', user.email).limit(1)).data?.[0] || null;
                }
                const role = member?.role === 'caregiver' || member?.role === 'nanny' ? 'caregiver'
                    : member?.role === 'family' || member?.role === 'parent' || member?.role === 'both' ? 'family'
                    : wl?.role === 'caregiver' ? 'caregiver' : wl?.role ? 'family' : null;
                setRoleUnknown(!role); existingSchedule.current = member?.schedule || null;

                let prof: any = null;
                if (role === 'caregiver') {
                    prof = (await supabase.from('caregiver_profiles').select('*').eq('user_id', user.id).maybeSingle()).data;
                    seededServiceType.current = prof?.service_type || null;
                }
                const seed: OnboardingData = {
                    ...INITIAL_DATA,
                    intent: role,
                    firstName: member?.first_name || wl?.first_name || user.user_metadata?.first_name || '',
                    lastName: member?.last_name || wl?.last_name || user.user_metadata?.last_name || '',
                    email: user.email || '',
                    zipCode: member?.zip_code || wl?.zip_code || '',
                    phone: member?.phone || wl?.phone || '',
                    neighborhood: member?.neighborhood || '',
                    services: canonicalServices(role === 'caregiver'
                        ? [...(prof?.service_interests || []), prof?.service_type].filter(Boolean)
                        : (member?.care_types?.length ? member.care_types : wl?.service_interests)),
                    nannyShareInterest: !!member?.nanny_share_interest,
                    areas: prof?.preferred_cities || [],
                    ageGroups: prof?.age_groups || [],
                    yearsExperience: prof?.years_experience ? String(prof.years_experience) : '',
                    bio: member?.bio || '',
                    hourlyRate: prof?.hourly_rate != null ? String(prof.hourly_rate) : '',
                    languages: prof?.languages?.length ? prof.languages : (member?.languages || []),
                    days: member?.availability_days || [],
                    blocks: member?.availability_blocks || [],
                };
                // Refresh restore: the whole draft (arrays and booleans
                // included — the old restore dropped them), with role
                // always re-forced from the approved row.
                let next = seed;
                try {
                    const saved = localStorage.getItem(`opeari_onboarding_v2_${user.id}`);
                    if (saved) next = { ...seed, ...JSON.parse(saved), intent: role ?? JSON.parse(saved).intent ?? null, email: seed.email };
                } catch { /* a bad draft never blocks the seed */ }
                setData(next);
                loaded.current = true;
                // Step bypass stays sane: later screens need the basics.
                if (step > 0 && !(next.firstName.trim() && isZip(next.zipCode))) setSearchParams({ step: '0' });
            } finally { setLoading(false); }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (loaded.current && userId.current) {
            try { localStorage.setItem(`opeari_onboarding_v2_${userId.current}`, JSON.stringify(data)); } catch { /* private mode */ }
        }
    }, [data]);

    const updateData = (field: keyof OnboardingData, value: any) =>
        setData(prev => (field === 'intent' && !roleUnknown ? prev : { ...prev, [field]: value }));

    const basicsOk = !!(data.intent && data.firstName.trim() && isZip(data.zipCode));

    async function persist(mode: 'complete' | 'later') {
        if (saving || !data.intent) return;
        setSaving(true); setSaveError(null);
        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user?.email) throw new Error('no session');
            await ensureMemberRow();
            const caregiver = data.intent === 'caregiver';

            if (caregiver) {
                const rate = parseInt(String(data.hourlyRate).replace(/[^0-9]/g, ''), 10);
                const { error } = await supabase.from('caregiver_profiles').upsert({
                    user_id: user.id,
                    service_interests: data.services,
                    service_type: seededServiceType.current || data.services[0] || null,
                    preferred_cities: data.areas,
                    age_groups: data.ageGroups,
                    years_experience: data.yearsExperience || null,
                    hourly_rate: Number.isFinite(rate) && rate > 0 ? rate : null,
                    languages: data.languages,
                    zip_code: isZip(data.zipCode) ? data.zipCode : null,
                }, { onConflict: 'user_id' });
                if (error) throw error;
            } else {
                const named = data.kids.filter(k => k.firstName.trim());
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
                    phone: isPhone(data.phone) ? normalizePhone(data.phone) : (data.phone || null),
                    neighborhood: data.neighborhood.trim() || null,
                    ...(caregiver
                        ? { bio: data.bio.trim() || null, languages: data.languages,
                            availability_days: data.days, availability_blocks: data.blocks,
                            schedule: { ...(existingSchedule.current && typeof existingSchedule.current === 'object' ? existingSchedule.current : {}), days: data.days, flexible: false }, schedule_flexible: false }
                        : { care_types: data.services, nanny_share_interest: data.nannyShareInterest }),
                });
            }
            // Role is approval's; written only when no approved row named one.
            if (roleUnknown) memberPayload.role = data.intent;
            const { error: memberError } = await supabase.from('members').update(memberPayload).eq('id', user.id);
            if (memberError) throw memberError;

            const { error: metaError } = await supabase.auth.updateUser({ data: mode === 'complete'
                ? { intent: data.intent, onboarding_complete: true, onboarding_skipped_at: null }
                : { intent: data.intent, onboarding_skipped_at: stamp } });
            if (metaError && mode === 'later') throw metaError;
            try { localStorage.removeItem(`opeari_onboarding_v2_${user.id}`); } catch { /* ignore */ }
            navigate('/village', { replace: true });
        } catch (err) {
            console.error('Onboarding save failed:', err);
            setSaveError('failed');
        } finally { setSaving(false); }
    }

    return {
        step, total, data, loading, saving, saveError, roleUnknown, basicsOk,
        updateData, setStep,
        nextStep: () => setStep(step + 1), prevStep: () => setStep(step - 1),
        handleFinish: () => persist('complete'), handleLater: () => persist('later'),
    };
}
