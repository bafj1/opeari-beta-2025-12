import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { INITIAL_DATA } from './OnboardingTypes';
import type { OnboardingData } from './OnboardingTypes';
import { determineVettingRequirements } from '../../lib/vetting';
import { ensureMemberRow } from '../../lib/auth/ensureMemberRow';

export function useOnboarding() {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();

    // Derive step from URL (Source of Truth) to support Browser Back Button
    const step = parseInt(searchParams.get('step') || '0');

    const setStep = (newStep: number | ((prev: number) => number)) => {
        const nextValue = typeof newStep === 'function' ? newStep(step) : newStep;
        setSearchParams({ step: nextValue.toString() });
        window.scrollTo(0, 0);
    };
    const [data, setData] = useState<OnboardingData>(INITIAL_DATA);
    const [loading, setLoading] = useState(false);

    const [passwordConfirm, setPasswordConfirm] = useState('');

    // UI Local state that doesn't need to be in main data object but affects UI
    // hostingInterest moved to OnboardingData
    const [showSomethingElseInput, setShowSomethingElseInput] = useState(false);
    const [userId, setUserId] = useState<string | null>(null);
    const [hasRestored, setHasRestored] = useState(false);

    useEffect(() => {
        async function loadProfile() {
            setLoading(true)
            try {
                const { data: { session } } = await supabase.auth.getSession()

                if (!session) {
                    setLoading(false)
                    // Check if URL hash contains an auth error (expired/used magic link)
                    const hash = window.location.hash
                    if (hash.includes('error=') || hash.includes('access_denied')) {
                        console.warn('Onboarding: Auth error detected in URL hash, redirecting to login')
                        navigate('/login', { replace: true })
                    }
                    return
                }

                const user = session.user
                setUserId(user.id)

                // --- PHASE 2: RESTORE LOCAL STORAGE ---
                const storageKey = `opeari_onboarding_progress_${user.id}`
                const isInvite = searchParams.get('source') === 'invite' || searchParams.get('invite')

                // If this is an invite flow, we skip restoring old progress to ensure they start fresh
                // UNLESS they have completed onboarding before (handled by not showing onboarding at all typically, but good to be safe)
                if (isInvite) {
                    console.log('Invite flow detected: Skipping local storage restore to force fresh start.')
                }

                try {
                    const saved = localStorage.getItem(storageKey)
                    if (saved && !isInvite) {
                        const parsed = JSON.parse(saved)
                        // Restore Data (Non-destructive patch)
                        if (parsed.data) {
                            setData(prev => {
                                const next = { ...prev }
                                let changed = false
                                Object.keys(parsed.data).forEach(k => {
                                    const key = k as keyof OnboardingData;
                                    const val = parsed.data[key];
                                    // Only apply if stored value is non-empty AND prev is empty
                                    // Handle strings with trim, others just truthy check
                                    const isNonEmpty = typeof val === 'string' ? val.trim() : (val !== null && val !== undefined);

                                    if (isNonEmpty && (prev[key] === null || prev[key] === undefined || prev[key] === '')) {
                                        (next as any)[key] = val; // Direct assignment to preserve type
                                        changed = true;
                                    }
                                })
                                return changed ? next : prev
                            })
                        }
                        // Restore Step (Update URL)
                        if (typeof parsed.step === 'number') {
                            setSearchParams({ step: String(parsed.step) })
                        }
                        console.log('Restored progress from local storage')
                    }
                } catch (e) {
                    console.error('Failed to restore progress', e)
                    localStorage.removeItem(storageKey)
                } finally {
                    setHasRestored(true);
                }


                // --- PHASE 1: PREFILL LOGIC (REVISED) ---
                // Helper to safely get string
                const safeStr = (val: any) => val ? String(val).trim() : ''

                // 1. Fetch from 'members'
                const { data: member } = await supabase
                    .from('members')
                    .select('*')
                    .eq('id', user.id)
                    .maybeSingle()

                // HOTFIX: Priority Redirect if DB says complete
                // This breaks the loop if localStorage or Auth Metadata is stale
                if (member?.onboarding_complete) {
                    console.log('User is already onboarded (DB Source of Truth). Redirecting to village...');
                    // Clear legacy storage to prevent loops
                    const storageKey = `opeari_onboarding_progress_${user.id}`
                    localStorage.removeItem(storageKey);

                    navigate('/village', { replace: true });
                    return;
                }

                // Check what we have from Members + Auth Metadata to decide if Waitlist is needed
                const hasFirst = !!(member?.first_name || user.user_metadata?.first_name)
                const hasLast = !!(member?.last_name || user.user_metadata?.last_name)
                const hasZip = !!member?.zip_code
                const hasPhone = !!member?.phone

                let waitlistEntry = null
                let waitlistQueried = false

                // 2. Conditional Waitlist Fetch
                // Only query if we are missing key fields
                if ((!hasFirst || !hasLast || !hasZip || !hasPhone) && user.email) {
                    waitlistQueried = true
                    const { data: wl } = await supabase
                        .from('waitlist')
                        .select('*')
                        .ilike('email', user.email)
                        .maybeSingle()
                    waitlistEntry = wl
                }

                // Temporary Debug Log
                console.log(`Prefill: members=[${member ? 'yes' : 'no'}], waitlist=[${waitlistQueried ? 'queried' : 'skipped'}]`)

                // 3. Non-Destructive Merge Strategy
                // Only update a field if logic provides a value AND current state is empty

                setData(prev => {
                    const next = { ...prev }
                    let changed = false

                    const trySet = (key: keyof OnboardingData, val: any) => {
                        const current = prev[key];

                        // Array Handling
                        if (Array.isArray(val) && Array.isArray(current)) {
                            // Only overwrite if current array is empty
                            if (val.length > 0 && current.length === 0) {
                                (next as any)[key] = val;
                                changed = true;
                            }
                            return;
                        }

                        // String/Primitive Handling
                        const cleanVal = safeStr(val)
                        // If we have a new value, AND the current state is empty/falsy
                        if (cleanVal && !current) {
                            (next as any)[key] = cleanVal
                            changed = true
                        }
                    }

                    // Migration: If we have legacy care_options in member row (stored as text array usually, or we might not have it mapped yet)
                    // Currently we don't fetch care_options from DB in the select('*') but if we did:
                    // For now, let's just ensure if we restore from localstorage and it has careOptions but not careNeedOptions, we map it.
                    // This is handled in the Restore Local Storage block if we did it right, but let's add a safety check here for the 'next' object state.

                    // Actually, let's look at Step 61 in useOnboarding which restores data.
                    // We might need to patch the restore logic.
                    // But for now, let's just make sure we default properly.



                    // Name
                    trySet('firstName', member?.first_name || waitlistEntry?.first_name || user.user_metadata?.first_name)
                    trySet('lastName', member?.last_name || waitlistEntry?.last_name || user.user_metadata?.last_name)

                    // Contact
                    // Email is special: we always trust Auth if missing
                    if (!prev.email && user.email) {
                        next.email = user.email
                        changed = true
                    }
                    trySet('zipCode', member?.zip_code || waitlistEntry?.zip_code)
                    trySet('phone', member?.phone || waitlistEntry?.phone)

                    // Intent Logic
                    if (!prev.intent) {
                        let detectedIntent = null
                        const mRole = member?.role
                        const wRole = waitlistEntry?.role

                        // Strict Canonical Signals Only
                        if (mRole === 'family') detectedIntent = 'family'
                        else if (mRole === 'caregiver') detectedIntent = 'caregiver'
                        else if (wRole === 'family') detectedIntent = 'family'
                        else if (wRole === 'caregiver') detectedIntent = 'caregiver'

                        // Legacy support for existing rows (if not yet migrated)
                        else if (mRole === 'parent') detectedIntent = 'family'
                        else if (mRole === 'nanny') detectedIntent = 'caregiver'

                        if (detectedIntent) {
                            next.intent = detectedIntent as any
                            changed = true
                        }
                    }

                    return changed ? next : prev
                })

            } catch (error) {
                console.error('Error loading profile:', error)
            } finally {
                setLoading(false)
            }
        }
        loadProfile()
    }, [])

    // --- PHASE 2: PERSISTENCE EFFECT ---
    useEffect(() => {
        if (!userId || !hasRestored) return

        const storageKey = `opeari_onboarding_progress_${userId}`
        const payload = {
            step,
            data
        }
        localStorage.setItem(storageKey, JSON.stringify(payload))
    }, [userId, step, data])

    useEffect(() => {
        // Safety: If user lands on Step 6 (legacy) or higher, redirect to Step 5 (Account)
        // so they can click "See My Village" to finish.
        const intent = data.intent;
        const isCaregiver = intent === 'caregiver';

        // Invite Override: If this is an invite flow, we ignore legacy step limits or completion
        const isInvite = searchParams.get('source') === 'invite' || searchParams.get('invite');
        if (isInvite) return;

        // STEP GUARD: Prevent skipping to Step 5 (Account) if Step 0 or 1 is not valid/complete
        // This stops users from hitting /onboarding?step=5 directly
        if (step >= 5) {
            // Check essential requirements
            // Basic Requirement: Intent + First Name + Zip
            const hasBasicInfo = !!(data.intent && data.firstName && data.zipCode);

            if (!hasBasicInfo) {
                console.warn('Step Guard: Attempted to access Step 5 without basics. Redirecting to Step 0.');
                setStep(0);
                return;
            }
        }

        if (step > 5 && !isCaregiver) {
            setStep(5);
        }
    }, [step, data.intent, searchParams, data.firstName, data.zipCode]);



    const updateData = (field: keyof OnboardingData, value: any) => {
        setData(prev => ({ ...prev, [field]: value }));
    };

    const nextStep = () => {
        setStep(prev => prev + 1);
    };

    const prevStep = () => {
        setStep(prev => prev - 1);
    };

    const [saveError, setSaveError] = useState<string | null>(null);

    const handleFinish = async () => {
        setLoading(true);
        setSaveError(null);
        console.log('=== ONBOARDING SAVE START ===');

        // Failsafe: navigate to village after 12 seconds no matter what
        const failsafeNav = setTimeout(() => {
            console.warn('handleFinish: Failsafe navigation after 12s');
            setLoading(false);
            navigate('/village', { replace: true });
        }, 12000);

        try {
            // 1. Determine Canonical Intent
            const rawIntent = data.intent;
            // Already normalized by type, but ensuring we just use it directly
            const canonicalIntent = rawIntent;

            if (!canonicalIntent || (canonicalIntent !== 'caregiver' && canonicalIntent !== 'family')) {
                console.error('CRITICAL: Unknown intent during save:', rawIntent);
                setSaveError('Invalid account type selected. Please refresh and try again.');
                setLoading(false);
                return;
            }

            // CRITICAL: Ensure Member Row Exists & Validate Session
            const { data: { user: authUser } } = await supabase.auth.getUser();

            if (!authUser || !authUser.email) {
                console.error('CRITICAL: No authenticated user or EMAIL found during save.');
                setSaveError('Your session appears invalid. Please try refreshing or logging in again.');
                setLoading(false);
                return;
            }

            // double check guarantees
            await ensureMemberRow();

            if (authUser) {
                // Batch 4 (UX-02): metadata only — onboarding never
                // sets a password. It used to staple data.password
                // onto this updateUser (8-char minimum, no breach
                // check, no history), bypassing the one
                // change-password door and duplicating the set the
                // forced-change gate already required at sign-in.
                // The password is set at the gate and in Settings,
                // both through the door; there is no third path.
                const updates: any = {
                    data: {
                        intent: canonicalIntent, // Standardized key
                        first_name: data.firstName || '',
                        last_name: data.lastName || '',
                        onboarding_complete: true
                    }
                };

                const { error: updateError } = await supabase.auth.updateUser(updates);

                if (updateError) {
                    console.error('Failed to update user metadata:', updateError);
                    setSaveError(updateError.message);
                    setLoading(false);
                    return;
                } else {
                    console.log('User metadata updated successfully');
                }
            }

            if (!authUser) {
                console.error('NO AUTH USER FOUND');
                throw new Error('No user session found');
            }

            // 3. Save Logic (Wrapped in Timeout)
            const savePromise = async () => {
                // ... (Original logic for Family/Caregiver save moved here) ...
                // 2. Branch Logic based on Canonical Intent

                // --- CAREGIVER SAVE LOGIC ---
                if (canonicalIntent === 'caregiver') {
                    console.log('Starting Caregiver Save Sequence...');

                    // A. Upsert Base Member Profile (Shared Data) - ensures row exists
                    const memberUpdatePayload = {
                        first_name: data.firstName,
                        last_name: data.lastName,
                        // Email REQUIRED for Not-Null Constraint
                        email: authUser.email,
                        phone: data.phone,
                        zip_code: data.zipCode,
                        neighborhood: data.neighborhood,
                        bio: data.bio, // Shared bio
                        role: 'caregiver',
                        onboarding_complete: true,
                    };

                    const { error: memberError } = await supabase
                        .from('members')
                        .upsert({ id: authUser.id, ...memberUpdatePayload }, { onConflict: 'id' });

                    if (memberError) {
                        // Treat 409/duplicate as success (concurrent ensureMemberRow call)
                        if (memberError.code === '23505' || memberError.message?.includes('duplicate')) {
                            console.log('handleFinish: Member row conflict, treating as success');
                        } else {
                            console.error('Error upserting member base data:', memberError);
                            throw memberError;
                        }
                    }

                    // Map Logistics to Transportation "Own Car" if applicable
                    let transportation = 'none';
                    if (data.logistics?.includes('own_car')) transportation = 'own_car';
                    else if (data.logistics?.includes('driver_license')) transportation = 'own_car';

                    // B. Upsert Caregiver Profile (Professional Data)
                    // Strict adherence to data_contract.md - only profile fields
                    const caregiverPayload = {
                        user_id: authUser.id,

                        // Professional Details
                        role_type: data.caregiverRole,
                        secondary_roles: data.secondaryRoles || [],
                        years_experience: data.yearsExperience,
                        hourly_rate: data.hourlyRate ? parseInt(data.hourlyRate.replace(/[^0-9]/g, ''), 10) : null,
                        logistics: data.logistics || [],

                        // JSONB Structures
                        certifications: data.certifications?.map(c => ({ name: c, verified: false })) || [],

                        // Availability answers (golden-path rehearsal,
                        // 2026-12-09): the wizard's Availability step
                        // collects availabilityType + scheduleNotes and
                        // this save used to drop both — and stamped
                        // availability_days/blocks to [] on top, so a
                        // caregiver who later set real days in Settings
                        // and re-ran onboarding would lose them. The
                        // answers now persist to caregiver_profiles, the
                        // store the matching fit check reads first
                        // (Opportunities + the previews RPC). Days and
                        // blocks are NOT written here at all: the
                        // wizard collects none, and omitting them lets
                        // the upsert keep whatever Settings saved.
                        availability_type: data.availabilityType || null,
                        schedule_notes: data.scheduleNotes || null,

                        // Existing Fields from V4/Settings
                        age_groups: data.ageGroups || [],
                        languages: [],

                        // Derived/Mapped Fields
                        transportation: transportation,

                        // Status Flags - REMOVED
                    };

                    console.log('Upserting Caregiver Profile:', caregiverPayload);

                    const { error: cgError } = await supabase
                        .from('caregiver_profiles')
                        .upsert(caregiverPayload, { onConflict: 'user_id' })
                        .select();

                    if (cgError) {
                        console.error('Error upserting caregiver profile:', cgError);
                        throw cgError;
                    }
                } else {
                    // --- FAMILY SAVE LOGIC ---
                    // Calculate Vetting Requirements
                    determineVettingRequirements(data, data.hostingInterest);

                    // Helpers for derived fields
                    const deriveAgeGroups = (kids: any[]) => {
                        const groups: string[] = [];
                        kids.forEach(k => {
                            // CHANGED: Use birthYear to calculate age
                            if (!k.birthYear) return;
                            const currentYear = new Date().getFullYear();
                            const age = currentYear - parseInt(k.birthYear);
                            if (isNaN(age)) return; // Skip if invalid

                            if (age <= 1) groups.push('infant');
                            else if (age <= 3) groups.push('toddler');
                            else if (age <= 5) groups.push('preschool');
                            else if (age <= 12) groups.push('school_age');
                            else groups.push('teen');
                        });
                        return [...new Set(groups)]; // Unique
                    };

                    const deriveAvailability = (schedule: Record<string, string[]>) => {
                        const days = new Set<string>();
                        const blocks = new Set<string>();

                        Object.entries(schedule).forEach(([day, times]) => {
                            if (times && times.length > 0) {
                                days.add(day);
                                times.forEach(t => blocks.add(t)); // Assuming schedule uses same block keys: morning, afternoon, etc.
                            }
                        });

                        return {
                            days: Array.from(days),
                            blocks: Array.from(blocks)
                        };
                    };

                    const { days, blocks } = deriveAvailability(data.schedule);

                    const userPayload = {
                        // Shared Identity
                        first_name: data.firstName,
                        last_name: data.lastName || '',
                        // Email REQUIRED for Not-Null Constraint
                        email: authUser.email,
                        zip_code: data.zipCode,
                        neighborhood: data.neighborhood,

                        role: 'family',
                        onboarding_complete: true,

                        // New Intel-Lite Fields
                        hosting_interest: (data.careOfferOptions || []).includes('host-share'), // Derived Single Source of Truth

                        // Persist Split Arrays
                        care_need_options: data.careNeedOptions || [],
                        care_offer_options: data.careOfferOptions || [],
                        care_specific_needs: data.careSpecificNeeds || null,

                        target_budget: null, // Legacy field (optional to keep or remove, setting null to safe)
                        target_budget_range: data.targetBudget || null, // New Stable Field

                        current_care_setup: data.currentCareSetup || null,

                        // Mapped Arrays
                        children_age_groups: deriveAgeGroups(data.kids),
                        availability_days: days,
                        availability_blocks: blocks,

                        schedule: {
                            flexible: data.scheduleFlexible,
                            grid: data.schedule
                        },

                        // Derived Bio
                        // Generating bio from new strict fields
                        bio: data.bio || `Looking for: ${(data.careNeedOptions || []).join(', ')}`,
                        languages: [], // Default
                    };

                    const { error } = await supabase
                        .from('members')
                        .upsert({ id: authUser.id, ...userPayload }, { onConflict: 'id' });

                    if (error) {
                        // Treat 409/duplicate as success (concurrent ensureMemberRow call)
                        if (error.code === '23505' || error.message?.includes('duplicate')) {
                            console.log('handleFinish: Family member row conflict, treating as success');
                        } else {
                            throw error;
                        }
                    }

                    // Expecting (2026-12-05 spec, Part 1): FamilyStep
                    // already collects "We're expecting" + timing and
                    // promises future matching on them — persist the
                    // answers in this same completion flow instead of
                    // discarding them (members.expecting columns,
                    // migration 20261205080000). Best-effort garnish,
                    // the walkthrough skip-record pattern: a failed
                    // expecting write logs and never blocks the
                    // family's onboarding — the member row above is
                    // already saved. The family can view, correct, or
                    // remove this anytime in Settings → Children.
                    try {
                        const { error: expectingError } = await supabase
                            .from('members')
                            .update({
                                expecting: !!data.expecting,
                                expecting_timing: data.expecting ? (data.expectingTiming || null) : null,
                                expecting_updated_at: new Date().toISOString(),
                            })
                            .eq('id', authUser.id);
                        if (expectingError) {
                            console.error('Expecting write failed (non-blocking):', expectingError);
                        }
                    } catch (expectingErr) {
                        console.error('Expecting write failed (non-blocking):', expectingErr);
                    }

                    // Children (golden-path rehearsal, 2026-12-09):
                    // the wizard's Family step collects each child
                    // (first name, birth year) and this save used to
                    // keep only the derived age-group labels on the
                    // member row — the child herself never became a
                    // kids row, so she existed nowhere a list, a care
                    // need, or the walkthrough could see. Persist one
                    // kids row per named child, in the shape the
                    // Settings KidsPanel writes. Same garnish posture
                    // as the expecting write above: a failed insert
                    // logs and never blocks onboarding — the member
                    // row is already saved, and the child can be
                    // added in Settings. Re-runs are guarded by a
                    // read of the existing rows (same first name +
                    // birth year is the same child).
                    try {
                        const namedKids = (data.kids || []).filter(k => k.firstName && k.firstName.trim());
                        if (namedKids.length > 0) {
                            const { data: existingKids } = await supabase
                                .from('kids')
                                .select('first_name, birth_year')
                                .eq('user_id', authUser.id);
                            const seen = new Set(
                                (existingKids || []).map(k => `${(k.first_name || '').trim().toLowerCase()}|${k.birth_year ?? ''}`)
                            );
                            const rows = namedKids
                                .map(k => {
                                    const firstName = k.firstName.trim();
                                    const birthYear = k.birthYear ? parseInt(k.birthYear, 10) : null;
                                    const birthMonth = k.month ? parseInt(k.month, 10) : null;
                                    return {
                                        user_id: authUser.id,
                                        first_name: firstName,
                                        name: firstName,
                                        birth_year: Number.isNaN(birthYear as number) ? null : birthYear,
                                        birth_month: Number.isNaN(birthMonth as number) ? null : birthMonth,
                                        key: `${firstName.toLowerCase()}|${birthYear ?? ''}`,
                                    };
                                })
                                .filter(r => !seen.has(r.key))
                                .map(({ key: _key, ...row }) => row);
                            if (rows.length > 0) {
                                const { error: kidsError } = await supabase.from('kids').insert(rows);
                                if (kidsError) {
                                    console.error('Wizard kids write failed (non-blocking):', kidsError);
                                }
                            }
                        }
                    } catch (kidsErr) {
                        console.error('Wizard kids write failed (non-blocking):', kidsErr);
                    }
                }
            };

            // TIMEOUT WRAPPER
            const TIMEOUT_MS = 15000; // 15s hard timeout
            await Promise.race([
                savePromise(),
                new Promise((_, reject) => setTimeout(() => reject(new Error('Request timed out. Please try again.')), TIMEOUT_MS))
            ]);

            console.log('=== ONBOARDING SAVE SUCCESS ===');
            clearTimeout(failsafeNav);
            // Clear LocalStorage on success
            if (authUser) {
                localStorage.removeItem(`opeari_onboarding_progress_${authUser.id}`)
            }

            // Navigate to Success Page (Village Reveal)
            navigate('/village');
        } catch (err: any) {
            clearTimeout(failsafeNav);
            console.error('=== ONBOARDING SAVE FAILED ===', err);
            // If it's a Supabase error it might have details
            if (err.message) console.error('Error Message:', err.message);
            if (err.details) console.error('Error Details:', err.details);
            if (err.hint) console.error('Error Hint:', err.hint);

            setSaveError(err.message || 'Failed to save.');
            // Auth metadata already has onboarding_complete=true, so navigate anyway
            console.log('Save had errors but auth metadata is set — navigating to /village');
            setTimeout(() => {
                navigate('/village', { replace: true });
            }, 2000); // Brief delay to show error, then redirect
        } finally {
            setLoading(false);
        }
    };

    const isStepValid = () => {
        // Shared Step 0
        if (step === 0) return !!data.intent;

        // Normalize for validation check
        const intent = data.intent;
        const isCaregiver = intent === 'caregiver';

        // Caregiver Flow
        if (isCaregiver) {
            switch (step) {
                case 1: return !!(data.firstName && data.lastName && data.phone && data.phone.replace(/\D/g, '').length === 10 && data.zipCode?.length === 5); // About
                case 2: return !!(data.caregiverRole && data.yearsExperience && data.ageGroups?.length && data.bio); // Experience
                case 3: return !!data.availabilityType; // Availability
                case 4: return true; // Verification (Informational)
                case 5: return true; // Account — informational since UX-02 (no password is set here)
                default: return true;
            }
        }

        // Family Flow (Existing)
        switch (step) {
            case 1: return !!(data.firstName?.trim() && data.zipCode?.trim() && data.zipCode.length === 5);
            // Updated validation: MUST have at least 1 need OR "something else" with text
            // Offers alone are not enough to proceed as a Family
            case 2: {
                const hasNeeds = data.careNeedOptions && data.careNeedOptions.length > 0;
                const isSomethingElse = hasNeeds && data.careNeedOptions.includes('something-else');

                // If "something else" is selected, require valid text
                if (isSomethingElse) {
                    return !!(data.careSpecificNeeds && data.careSpecificNeeds.trim().length > 0);
                }

                // Otherwise just need at least one option
                return hasNeeds;
            }
            case 3: return true;
            case 4: return true;
            case 5: return true;
            default: return true;
        }
    };

    return {
        step,
        data,
        loading,

        passwordConfirm,
        // Removed local hostingInterest state return, now in data
        showSomethingElseInput,
        setStep,
        setData,
        setPasswordConfirm,
        // Removed setHostingInterest return
        setShowSomethingElseInput,
        updateData,
        nextStep,
        prevStep,
        handleFinish,
        navigate,
        isStepValid,
        saveError
    };
}

