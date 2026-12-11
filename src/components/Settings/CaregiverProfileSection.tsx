import { useState, useEffect, type MutableRefObject } from 'react';
import { supabase } from '../../lib/supabase';
import { useViewer } from '../../hooks/useViewer';
import { certificationKeyOf, certificationNameOf, certificationLabelOf } from '../../lib/certifications';
import {
    canonicalKeyForText,
    isCanonicalSpecialty,
    nonCanonicalSpecialties,
    specialtyGroupsForKinds,
    suggestSpecialty,
    type SpecialtyDef,
} from '../../lib/specialties';
import { strings, useLang } from '../../lib/i18n';
import { AGE_GROUPS } from '../../lib/constants/careConstants';
import {
    ARRANGEMENT_TYPES, TRAVEL_MILE_CHIPS,
    preferencesFromRow, preferencesPayload, PREFERENCE_COLUMNS,
    type CaregiverPreferences,
} from '../../lib/caregiverPreferences';

// Service interests (2026-12-05): canonical values for the
// "I also offer" hand-raising, shared with the waitlist form's
// "What else would you use Opeari for?" — the operator reads both
// sides of the same gauge. Labels come from the i18n dictionary.
const serviceInterestValues = ['pet_care', 'birth_doula', 'postpartum_doula', 'night_nurse', 'live_in_nanny'] as const;

const helpWithOptions = [
    'Dishes',
    "Kids' laundry",
    'Tidying play areas',
    'Meal prep',
];

const certificationOptions = [
    'CPR / First Aid',
    'Early Childhood Education',
    'Child Development Associate (CDA)',
    'Special Needs Training',
    'Newborn Care Specialist',
    'Sleep Training',
    'Water Safety / Lifeguard',
    'Montessori',
    'RIE',
    // Caretaker services step 3 (2026-12-05): the doula and
    // nursing credentials, in the same stated-certification list —
    // same proof rule as every other entry (a proof document on
    // file, or it never displays). The profile renders the
    // credential ("Certified Postpartum Doula", "RN"), never a
    // job title like "night nurse".
    'Birth Doula Certification',
    'Postpartum Doula Certification',
    'Registered Nurse',
    'Licensed Vocational Nurse',
];

// Caretaker services step 3 (2026-12-05): the doula paperwork
// facts — what reimbursement paperwork the caregiver can provide
// a family. Canonical values stored on caregiver_profiles.
// doula_paperwork, validated at the app layer exactly like
// service_interests. Information only: Opeari never bills
// insurance and never handles reimbursements.
const doulaPaperworkValues = ['provides_receipts', 'hsa_fsa_paperwork', 'employer_benefits', 'medi_cal_enrolled'] as const;

// The service kinds that make a caregiver a doula or overnight
// newborn caregiver — the gate for the paperwork section below.
// Mirrors the referral taxonomy (pending_referrals.
// caretaker_services) and this section's own service_interests.
const doulaServiceValues = ['birth_doula', 'postpartum_doula', 'night_nurse'] as const;

interface CaregiverProfileSectionProps {
    // Settings facelift (round 11) — the double-save fix: this
    // section no longer owns a save button or a save of its own.
    // It registers its save with the Profile form (ProfilePanel),
    // whose ONE "Save Profile" action fires the shared Settings
    // save and then this section's payload, so a single tap
    // persists the union of both field sets.
    saverRef?: MutableRefObject<(() => Promise<void>) | null>;
}

export default function CaregiverProfileSection({ saverRef }: CaregiverProfileSectionProps) {
    const { viewer } = useViewer();
    const userId = viewer?.member?.id;
    const lang = useLang();
    const s = strings(lang);
    const [loading, setLoading] = useState(true);

    // Fields
    const [yearsExperience, setYearsExperience] = useState<string>('');
    const [hourlyRate, setHourlyRate] = useState<string>('');
    // Rate basis (Build #3, gap G-G): how many children the hourly
    // rate covers, as the caregiver states it — 1, 2, or 3 (shown as
    // "3+"). Null = not stated; the rate then renders with no
    // annotation anywhere. Hers to set: the founder set Carrie's
    // original value by hand because this control did not exist.
    const [rateBasis, setRateBasis] = useState<number | null>(null);
    const [certifications, setCertifications] = useState<string[]>([]);
    // Certification proof (2026-12-03): the documents on file, by
    // cert key. A certification shows on her profile only when a
    // row exists here — stated alone is not displayed. Uploads save
    // immediately (like the schedule grid), not with the section's
    // shared save: a document is a file, not a form field.
    const [proofDocs, setProofDocs] = useState<Record<string, { id: string; storage_path: string; file_name: string | null }>>({});
    const [proofBusyKey, setProofBusyKey] = useState<string | null>(null);
    const [proofError, setProofError] = useState<string | null>(null);
    const [education, setEducation] = useState<string>('');
    const [canLift, setCanLift] = useState(false);
    const [comfortableStairs, setComfortableStairs] = useState(false);
    const [helpWith, setHelpWith] = useState<string[]>([]);
    // Service interests (2026-12-05): interest only — stored on the
    // profile, counted by the operator. Never rendered on the
    // public profile, never a bookable offering.
    const [serviceInterests, setServiceInterests] = useState<string[]>([]);
    // Due-date window (2026-12-05): free text the caretaker sets
    // for doula / overnight-newborn care ("March–May"), rendered
    // on her profile as "Accepting families due …" — only when a
    // doula/overnight offering actually displays there (an
    // endorsement names it). The field appears here once she has
    // raised a hand for doula or overnight care above.
    const [dueWindow, setDueWindow] = useState<string>('');
    // The profile's primary service type (set by the referral
    // approval carry-over; read here, edited nowhere in Settings).
    const [serviceType, setServiceType] = useState<string>('');
    // Doula paperwork facts (step 3, 2026-12-05): the checked
    // items show on her public profile — the section's own note
    // says so — but only while she has a doula or overnight
    // offering (see hasDoulaOffering below).
    const [doulaPaperwork, setDoulaPaperwork] = useState<string[]>([]);
    // Preference intake (2026-12-08): the standardized matching
    // preferences — cities + travel range, arrangement types,
    // rates by family size, ideal family, prefer-not — stored on
    // caregiver_profiles by migration 20261208020000 and edited
    // ONLY here (the dashboard walkthrough card guides her to
    // this block; it holds no second copy). Ages ride the
    // existing age_groups column, edited in the same block.
    const [prefs, setPrefs] = useState<CaregiverPreferences | null>(null);
    const [ageGroups, setAgeGroups] = useState<string[]>([]);
    const [customCity, setCustomCity] = useState('');
    // Specialties (2026-12-08): the specific experience she
    // brings, from the canonical grouped list in
    // src/lib/specialties.ts. Canonical picks store as keys;
    // a free-text "Other" entry stores exactly as she typed
    // it. Displayed on her profile as stated — no proof or
    // endorsement gate (that is what separates a specialty
    // from a certification).
    const [specialties, setSpecialties] = useState<string[]>([]);
    const [otherSpecialty, setOtherSpecialty] = useState('');
    // A close canonical match for the "Other" text she just
    // typed, awaiting her yes/no ("Did you mean …?"). Her own
    // words are kept whenever she says no.
    const [otherSuggestion, setOtherSuggestion] = useState<{ text: string; suggestion: SpecialtyDef } | null>(null);

    useEffect(() => {
        if (!userId) return;

        async function loadProfile() {
            setLoading(true);
            try {
                const { data, error } = await supabase
                    .from('caregiver_profiles')
                    .select('*')
                    .eq('user_id', userId)
                    .maybeSingle();

                if (error) {
                    console.warn('Caregiver profile load:', error.message);
                } else if (data) {
                    setYearsExperience(data.years_experience?.toString() || '');
                    setHourlyRate(data.hourly_rate?.toString() || '');
                    setRateBasis(data.rate_basis_children != null ? Number(data.rate_basis_children) : null);
                    // The stored list mixes shapes: the wizard and
                    // the Settings save write { name, verified }
                    // objects, older rows hold plain strings.
                    // Normalize to name strings here — rendering an
                    // object entry as a React child crashed this
                    // section for every wizard-certified caregiver
                    // (golden-path rehearsal, 2026-12-09).
                    setCertifications(
                        (Array.isArray(data.certifications) ? data.certifications : [])
                            .map((c: any) => certificationNameOf(c))
                            .filter((n: string | null): n is string => !!n)
                    );
                    setEducation(data.education || '');
                    setHelpWith(data.help_with || []);
                    setServiceInterests(data.service_interests || []);
                    setDueWindow(data.due_window || '');
                    setServiceType(data.service_type || '');
                    setDoulaPaperwork(data.doula_paperwork || []);
                    setAgeGroups(Array.isArray(data.age_groups) ? data.age_groups : []);
                    setPrefs(preferencesFromRow(data));
                    setSpecialties(Array.isArray(data.specialties) ? data.specialties : []);
                }

                // Load physical capabilities from members table
                if (viewer?.member) {
                    setCanLift(viewer.member.can_lift_30lbs || false);
                    setComfortableStairs(viewer.member.comfortable_with_stairs || false);
                }

                // Load certification proof documents (own rows —
                // the table is owner-only at the data layer).
                try {
                    const { data: docs } = await supabase
                        .from('caregiver_certification_documents')
                        .select('id, cert_key, storage_path, file_name')
                        .eq('user_id', userId);
                    if (docs) {
                        const byKey: Record<string, { id: string; storage_path: string; file_name: string | null }> = {};
                        for (const d of docs) byKey[d.cert_key] = { id: d.id, storage_path: d.storage_path, file_name: d.file_name };
                        setProofDocs(byKey);
                    }
                } catch { /* pre-migration database: no proof rows, uploads simply unavailable */ }
            } catch (err) {
                console.warn('Caregiver profile load failed:', err);
            }
            setLoading(false);
        }

        loadProfile();
    }, [userId]);

    // This section's save payload — byte-for-byte the writes its own
    // "Save Caregiver Details" button used to fire (same upsert, same
    // education fallback, same members update for the physical
    // toggles). The double-save fix changed only WHO fires it: the
    // Profile form's single save action, via the registration below.
    // Failures stay console-only, exactly as they were when this was
    // a standalone button.
    const saveDetails = async () => {
        if (!userId) return;

        // Build payload — hourly_rate is the single source of truth for a
        // caregiver's rate (the old hourly_rate_min/max columns do not exist
        // in the live table, so the range editor could never save).
        const payload: Record<string, any> = {
            user_id: userId,
            years_experience: yearsExperience ? parseInt(yearsExperience) : null,
            certifications,
            hourly_rate: hourlyRate ? parseFloat(hourlyRate) : null,
            rate_basis_children: rateBasis,
            help_with: helpWith,
        };

        // Try to include education — column may not exist yet
        payload.education = education || null;
        // Same garnish treatment for service_interests (2026-12-05):
        // the column rides its own migration, and a profile save
        // must never fail because it has not landed yet.
        payload.service_interests = serviceInterests;
        // Same again for due_window (2026-12-05): its migration
        // (20261205050000) rides with the profile-offerings build.
        payload.due_window = dueWindow.trim() || null;
        // Same garnish treatment for doula_paperwork (step 3,
        // 2026-12-05): its column rides migration 20261205070000.
        payload.doula_paperwork = doulaPaperwork;
        // Preference intake (2026-12-08): ages join the payload
        // (age_groups is a baseline column), and the preference
        // columns ride as garnish on migration 20261208020000 —
        // a profile save must never fail because it has not
        // landed yet, so they join the retry-without list below.
        payload.age_groups = ageGroups;
        if (prefs) Object.assign(payload, preferencesPayload(prefs));
        // Same again for specialties (2026-12-08): its column
        // rides migration 20261208030000.
        payload.specialties = specialties;
        // The non-canonical "Other" entries are the long tail
        // the operator reviews — a genuinely new entry today is
        // a candidate canonical label tomorrow. They are stored
        // on the profile itself; this log line is the running
        // list of what is out there in her own words.
        const otherEntries = nonCanonicalSpecialties(specialties);
        if (otherEntries.length > 0) {
            console.info('[specialties] non-canonical "Other" entries saved:', otherEntries);
        }

        const { error } = await supabase
            .from('caregiver_profiles')
            .upsert(payload, { onConflict: 'user_id' });

        if (error) {
            // If a garnish column doesn't exist yet, retry without it
            const garnish = ['education', 'service_interests', 'due_window', 'doula_paperwork', 'specialties', ...PREFERENCE_COLUMNS];
            const missing = garnish.filter(
                (col) => error.message?.includes(col)
            );
            if (missing.length > 0 || error.code === 'PGRST204') {
                const drop = missing.length > 0 ? missing : garnish;
                console.warn(`Column(s) not yet available (${drop.join(', ')}), saving without them`);
                for (const col of drop) delete payload[col];
                const { error: retryError } = await supabase
                    .from('caregiver_profiles')
                    .upsert(payload, { onConflict: 'user_id' });
                if (retryError) {
                    console.error('Failed to save caregiver profile:', retryError);
                }
            } else {
                console.error('Failed to save caregiver profile:', error);
            }
        }

        // Save physical capabilities to members table
        await supabase.from('members').update({
            can_lift_30lbs: canLift,
            comfortable_with_stairs: comfortableStairs,
        }).eq('id', userId);
    };

    // Register with the Profile form so its one save action fires
    // this payload after the shared save. Re-registered on every
    // render so the closure always carries the latest field values;
    // unregistered on unmount so a hidden section can never save.
    useEffect(() => {
        if (!saverRef) return;
        saverRef.current = saveDetails;
        return () => {
            if (saverRef.current === saveDetails) saverRef.current = null;
        };
    });

    const toggleCertification = (cert: string) => {
        setCertifications(prev =>
            prev.includes(cert)
                ? prev.filter(c => c !== cert)
                : [...prev, cert]
        );
    };

    const toggleHelpWith = (item: string) => {
        setHelpWith(prev =>
            prev.includes(item)
                ? prev.filter(c => c !== item)
                : [...prev, item]
        );
    };

    const toggleServiceInterest = (value: string) => {
        setServiceInterests(prev =>
            prev.includes(value)
                ? prev.filter(c => c !== value)
                : [...prev, value]
        );
    };

    const toggleSpecialty = (key: string) => {
        setSpecialties(prev =>
            prev.includes(key)
                ? prev.filter(c => c !== key)
                : [...prev, key]
        );
    };

    const removeSpecialty = (value: string) => {
        setSpecialties(prev => prev.filter(c => c !== value));
    };

    // "Other" entry flow (2026-12-08): her words are matched
    // against the canonical list before they are stored. An
    // exact label match becomes the canonical pick; a close
    // match asks "Did you mean …?" and waits for her answer;
    // anything else is stored exactly as typed — genuinely new
    // entries are the point of the field.
    const addOtherSpecialty = () => {
        const text = otherSpecialty.trim();
        if (!text) return;
        if (specialties.includes(text)) {
            setOtherSpecialty('');
            return;
        }
        const exactKey = canonicalKeyForText(text);
        if (exactKey) {
            if (!specialties.includes(exactKey)) setSpecialties(prev => [...prev, exactKey]);
            setOtherSpecialty('');
            setOtherSuggestion(null);
            return;
        }
        const suggestion = suggestSpecialty(text);
        if (suggestion) {
            if (specialties.includes(suggestion.key)) {
                // She already carries the canonical pick — her
                // variant of its name adds nothing.
                setOtherSpecialty('');
                return;
            }
            setOtherSuggestion({ text, suggestion });
            return;
        }
        setSpecialties(prev => [...prev, text]);
        console.info('[specialties] non-canonical "Other" entry added:', text);
        setOtherSpecialty('');
    };

    const acceptOtherSuggestion = () => {
        if (!otherSuggestion) return;
        const key = otherSuggestion.suggestion.key;
        if (!specialties.includes(key)) setSpecialties(prev => [...prev, key]);
        setOtherSuggestion(null);
        setOtherSpecialty('');
    };

    const keepOtherAsTyped = () => {
        if (!otherSuggestion) return;
        const text = otherSuggestion.text;
        if (!specialties.includes(text)) {
            setSpecialties(prev => [...prev, text]);
            console.info('[specialties] non-canonical "Other" entry added:', text);
        }
        setOtherSuggestion(null);
        setOtherSpecialty('');
    };

    // Proof upload: the file goes to the private
    // certification-documents bucket under her own folder, then
    // the documents row records it. Replacing deletes the old row
    // first — the row's delete queues the old file for removal, so
    // no orphan is ever linked — then records the new file.
    // Un-selecting a certification keeps its document on file; if
    // she selects it again, the proof is already there.
    const handleProofUpload = async (cert: string, file: File | null) => {
        const key = certificationKeyOf(cert);
        if (!userId || !key || !file) return;
        setProofBusyKey(key);
        setProofError(null);
        try {
            const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
            const path = `${userId}/${key}/${Date.now()}-${safeName}`;
            const { error: upErr } = await supabase.storage
                .from('certification-documents')
                .upload(path, file, { upsert: false });
            if (upErr) throw upErr;
            const old = proofDocs[key];
            if (old) {
                await supabase.from('caregiver_certification_documents').delete().eq('id', old.id);
            }
            const { data: row, error: insErr } = await supabase
                .from('caregiver_certification_documents')
                .insert({ user_id: userId, cert_key: key, storage_path: path, file_name: file.name })
                .select('id, cert_key, storage_path, file_name')
                .single();
            if (insErr) throw insErr;
            setProofDocs(prev => ({ ...prev, [key]: { id: row.id, storage_path: row.storage_path, file_name: row.file_name } }));
        } catch (err) {
            console.error('Certification proof upload failed:', err);
            setProofError('That file could not be added. Please try a PDF or photo under 10 MB.');
        } finally {
            setProofBusyKey(null);
        }
    };

    const handleProofRemove = async (cert: string) => {
        const key = certificationKeyOf(cert);
        if (!userId || !key) return;
        const doc = proofDocs[key];
        if (!doc) return;
        setProofBusyKey(key);
        setProofError(null);
        try {
            // Delete the row first (its delete queues the file for
            // removal), then remove the file itself right away.
            const { error } = await supabase.from('caregiver_certification_documents').delete().eq('id', doc.id);
            if (error) throw error;
            await supabase.storage.from('certification-documents').remove([doc.storage_path]);
            setProofDocs(prev => {
                const next = { ...prev };
                delete next[key];
                return next;
            });
        } catch (err) {
            console.error('Certification proof removal failed:', err);
            setProofError('That proof could not be removed. Please try again.');
        } finally {
            setProofBusyKey(null);
        }
    };

    if (loading) {
        return (
            <div className="animate-pulse space-y-4 mt-8 pt-8 border-t border-[#8bd7c7]/30">
                <div className="h-6 bg-gray-100 rounded w-48" />
                <div className="h-10 bg-gray-100 rounded w-full" />
                <div className="h-10 bg-gray-100 rounded w-full" />
            </div>
        );
    }

    const serviceInterestLabels: Record<string, string> = {
        pet_care: s.serviceInterests.petCare,
        birth_doula: s.serviceInterests.birthDoula,
        postpartum_doula: s.serviceInterests.postpartumDoula,
        night_nurse: s.serviceInterests.nightNurse,
        live_in_nanny: s.serviceInterests.liveInNanny,
    };

    const doulaPaperworkLabels: Record<string, string> = {
        provides_receipts: s.doulaPaperwork.providesReceipts,
        hsa_fsa_paperwork: s.doulaPaperwork.hsaFsaPaperwork,
        employer_benefits: s.doulaPaperwork.employerBenefits,
        medi_cal_enrolled: s.doulaPaperwork.mediCalEnrolled,
    };

    const toggleDoulaPaperwork = (value: string) => {
        setDoulaPaperwork(prev =>
            prev.includes(value) ? prev.filter(v => v !== value) : [...prev, value]
        );
    };

    // Preference intake helpers (2026-12-08)
    const updatePrefs = (patch: Partial<CaregiverPreferences>) => {
        setPrefs(prev => (prev ? { ...prev, ...patch } : prev));
    };
    const toggleListValue = (list: string[], value: string) =>
        list.includes(value) ? list.filter(v => v !== value) : [...list, value];
    const addCustomCity = () => {
        if (!prefs) return;
        const name = customCity.trim().replace(/\s+/g, ' ');
        if (!name) return;
        const all = [...prefs.preferredCities, ...prefs.preferredCitiesCustom];
        if (!all.some(c => c.toLowerCase() === name.toLowerCase())) {
            updatePrefs({ preferredCitiesCustom: [...prefs.preferredCitiesCustom, name] });
        }
        setCustomCity('');
    };

    // The paperwork section (and its profile display) exists only
    // for a caregiver with a doula or overnight offering: her
    // primary service type says so (the referral approval
    // carry-over), or she raised the hand herself in "I Also
    // Offer" above. A childcare-only sitter never sees these
    // fields. When step 2's endorsement-per-offering data lands,
    // this gate tightens to endorsed offerings — one helper, one
    // place.
    const hasDoulaOffering =
        (doulaServiceValues as readonly string[]).includes(serviceType) ||
        serviceInterests.some(v => (doulaServiceValues as readonly string[]).includes(v));

    return (
        <div className="mt-8 pt-8 border-t border-[#8bd7c7]/30">
            <h2 className="text-lg font-bold text-[#1e6b4e] mb-1">Caregiver Details</h2>
            <p className="text-sm text-[#546E5C] mb-6">
                Help families learn more about your experience and qualifications.
            </p>

            {/* Years of Experience */}
            <div className="mb-6">
                <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                    Years of Experience
                </label>
                <select
                    value={yearsExperience}
                    onChange={(e) => setYearsExperience(e.target.value)}
                    className="w-full sm:w-48 px-4 py-2.5 border border-[#546E5C] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1E6B4E] focus:border-transparent text-sm bg-white"
                    aria-label="Years of childcare experience"
                >
                    <option value="">Select...</option>
                    <option value="1">Less than 1 year</option>
                    <option value="2">1-2 years</option>
                    <option value="3">3-5 years</option>
                    <option value="7">5-10 years</option>
                    <option value="10">10+ years</option>
                </select>
            </div>

            {/* Hourly Rate — caregiver_profiles.hourly_rate is the one source of truth */}
            <div className="mb-6">
                <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                    Hourly Rate
                </label>
                <p className="text-xs text-[#546E5C] mb-2">
                    This helps families understand your expectations. You can always negotiate.
                </p>
                <div className="relative w-full">
                    <span aria-hidden="true" className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#546E5C] text-sm font-semibold pointer-events-none">$</span>
                    <input
                        type="number"
                        value={hourlyRate}
                        onChange={(e) => setHourlyRate(e.target.value)}
                        placeholder="25"
                        className="w-full border border-[#546E5C] rounded-xl text-sm text-[#1e6b4e] focus:border-[#1e6b4e] focus:ring-1 focus:ring-[#1e6b4e]/20 focus:outline-none"
                        // Inline padding on purpose (build #22): the
                        // global input rule in opeari-tokens.css is
                        // unlayered CSS and overrides Tailwind's pl-8,
                        // which is why "$25" rendered as "$5" — the $
                        // sat on top of the first digit.
                        style={{ paddingLeft: 34, paddingRight: 52, paddingTop: 10, paddingBottom: 10 }}
                        aria-label="Hourly rate"
                        min="0"
                        max="200"
                    />
                    <span aria-hidden="true" className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#546E5C] text-sm pointer-events-none">/ hr</span>
                </div>

                {/* Rate basis (Build #3, G-G): the picker the
                    rate-basis pilot's follow-through promised — the
                    sitter states what her rate covers, and every
                    surface renders it with her rate ("$25/hr · for 1
                    child"). Stored 1 / 2 / 3, where 3 reads "3+". */}
                <div className="mt-4">
                    <span className="block text-xs font-bold text-[#546E5C] uppercase tracking-wide mb-2">
                        This rate is for
                    </span>
                    <div className="flex flex-wrap gap-2" role="group" aria-label="How many children your rate covers">
                        {[
                            { value: 1, label: '1 child' },
                            { value: 2, label: '2 children' },
                            { value: 3, label: '3+ children' },
                        ].map(opt => {
                            const active = rateBasis === opt.value;
                            return (
                                <button
                                    key={opt.value}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => setRateBasis(active ? null : opt.value)}
                                    className={`px-3.5 py-2 rounded-full text-sm font-medium border transition-all ${active
                                        ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]'
                                        : 'bg-white text-[#546E5C] border-[#8bd7c7]/40 hover:border-[#8bd7c7]'
                                        }`}
                                >
                                    {opt.label}
                                </button>
                            );
                        })}
                    </div>
                    <p className="text-xs text-[#546E5C] mt-2">
                        {rateBasis != null && hourlyRate
                            ? `Families see your rate as "$${hourlyRate}/hr · for ${rateBasis === 1 ? '1 child' : rateBasis === 2 ? '2 children' : '3+ children'}".`
                            : 'Families see this with your rate — for example, "$25/hr · for 1 child". Leave it unset and your rate shows on its own.'}
                    </p>
                </div>
            </div>

            {/* Physical Capabilities — directly under the rate: whether a
                caregiver can handle a family's stairs, hills and lifting
                is one of the first things a parent weighs. */}
            <div className="mb-6">
                <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-3">
                    Physical Capabilities
                </label>
                <div className="space-y-3">
                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-sm font-medium text-[#1e6b4e]">Can lift 30+ lbs</p>
                            <p className="text-xs text-[#546E5C]">Comfortable carrying toddlers, car seats, etc.</p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setCanLift(!canLift)}
                            className="relative w-11 h-6 rounded-full transition-colors"
                            style={{ backgroundColor: canLift ? '#1e6b4e' : '#d1d5db' }}
                            role="switch"
                            aria-checked={canLift}
                        >
                            <div className="absolute top-0.5 w-5 h-5 bg-white rounded-full shadow-sm transition-all"
                                style={{ left: canLift ? '22px' : '2px' }} />
                        </button>
                    </div>

                    <div className="border-t border-[#8bd7c7]/10" />

                    <div className="flex items-center justify-between">
                        <div>
                            <p className="text-sm font-medium text-[#1e6b4e]">Comfortable with hills and stairs</p>
                            <p className="text-xs text-[#546E5C]">Can navigate stairs, hills, multi-level homes</p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setComfortableStairs(!comfortableStairs)}
                            className="relative w-11 h-6 rounded-full transition-colors"
                            style={{ backgroundColor: comfortableStairs ? '#1e6b4e' : '#d1d5db' }}
                            role="switch"
                            aria-checked={comfortableStairs}
                        >
                            <div className="absolute top-0.5 w-5 h-5 bg-white rounded-full shadow-sm transition-all"
                                style={{ left: comfortableStairs ? '22px' : '2px' }} />
                        </button>
                    </div>
                </div>
            </div>

            {/* Happy to help with — small household help a caregiver is
                glad to fold into a care session. */}
            <div className="mb-6">
                <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                    Happy to Help With
                </label>
                <p className="text-xs text-[#546E5C] mb-3">
                    Little extras you are glad to do during care. Families see these on your profile.
                </p>
                <div className="flex flex-wrap gap-2">
                    {helpWithOptions.map(item => (
                        <button
                            key={item}
                            type="button"
                            onClick={() => toggleHelpWith(item)}
                            className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${helpWith.includes(item)
                                ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]'
                                : 'bg-white text-[#546E5C] border-[#8bd7c7]/30 hover:border-[#8bd7c7]'
                                }`}
                            aria-pressed={helpWith.includes(item)}
                            aria-label={`Happy to help with: ${item}`}
                        >
                            {item}
                        </button>
                    ))}
                </div>
            </div>

            {/* I also offer (2026-12-05): hand-raising for services
                Opeari does not offer yet. Interest only — these
                chips never render on the public profile, create no
                offering, and open no booking path. The note says so
                in as many words. */}
            <div className="mb-6">
                <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                    {s.serviceInterests.label}
                </label>
                <p className="text-xs text-[#546E5C] mb-3">
                    {s.serviceInterests.note}
                </p>
                <div className="flex flex-wrap gap-2">
                    {serviceInterestValues.map(value => (
                        <button
                            key={value}
                            type="button"
                            onClick={() => toggleServiceInterest(value)}
                            className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${serviceInterests.includes(value)
                                ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]'
                                : 'bg-white text-[#546E5C] border-[#8bd7c7]/30 hover:border-[#8bd7c7]'
                                }`}
                            aria-pressed={serviceInterests.includes(value)}
                            aria-label={`${s.serviceInterests.label}: ${serviceInterestLabels[value]}`}
                        >
                            {serviceInterestLabels[value]}
                        </button>
                    ))}
                </div>
            </div>

            {/* Specialties (2026-12-08): the specific experience
                she brings, picked from the canonical grouped
                list (src/lib/specialties.ts) — the groups shown
                follow the kinds of care on her profile, the same
                gating pattern as the doula paperwork below. A
                specialty is an experience claim, not a
                credential: unlike certifications, these show on
                her profile as she states them, with no proof
                gate. The "Other" line catches the long tail —
                her words are matched against the list first
                ("Did you mean …?"), and genuinely new entries
                are stored as typed. */}
            <div className="mb-6">
                <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                    Specialties
                </label>
                <p className="text-xs text-[#546E5C] mb-3">
                    The specific experience behind the care you offer — what you are especially good at.
                    Families see these on your profile just as you state them, and we use them to match
                    you with families looking for exactly that experience.
                </p>
                {specialtyGroupsForKinds([serviceType, ...serviceInterests].filter(Boolean)).map(group => (
                    <div key={group.key} className="mb-4">
                        <p className="text-xs font-bold text-[#1e6b4e] mb-2">{group.label}</p>
                        <div className="flex flex-wrap gap-2">
                            {group.specialties.map(spec => (
                                <button
                                    key={spec.key}
                                    type="button"
                                    onClick={() => toggleSpecialty(spec.key)}
                                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${specialties.includes(spec.key)
                                        ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]'
                                        : 'bg-white text-[#546E5C] border-[#8bd7c7]/30 hover:border-[#8bd7c7]'
                                        }`}
                                    aria-pressed={specialties.includes(spec.key)}
                                    aria-label={`Specialty: ${spec.label}`}
                                >
                                    {spec.label}
                                </button>
                            ))}
                        </div>
                    </div>
                ))}

                {/* Her own "Other" entries, stored as typed —
                    removable like any other pick. */}
                {specialties.some(v => !isCanonicalSpecialty(v)) && (
                    <div className="flex flex-wrap gap-2 mb-3">
                        {specialties.filter(v => !isCanonicalSpecialty(v)).map(value => (
                            <span
                                key={value}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-[#1e6b4e] text-white border border-[#1e6b4e]"
                            >
                                {value}
                                <button
                                    type="button"
                                    onClick={() => removeSpecialty(value)}
                                    aria-label={`Remove specialty: ${value}`}
                                    className="font-bold leading-none"
                                >
                                    ×
                                </button>
                            </span>
                        ))}
                    </div>
                )}
                <div className="flex gap-2">
                    <input
                        type="text"
                        value={otherSpecialty}
                        onChange={(e) => { setOtherSpecialty(e.target.value); setOtherSuggestion(null); }}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOtherSpecialty(); } }}
                        placeholder="Another specialty? Add it in your own words"
                        maxLength={80}
                        className="flex-1 px-4 py-2.5 border border-[#546E5C] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1E6B4E] focus:border-transparent text-sm"
                        aria-label="Add another specialty in your own words"
                    />
                    <button
                        type="button"
                        onClick={addOtherSpecialty}
                        className="shrink-0 px-4 py-2.5 rounded-xl text-sm font-semibold border border-[#1e6b4e] text-[#1e6b4e] hover:bg-[#d8f5e5]/50"
                    >
                        Add
                    </button>
                </div>
                {otherSuggestion && (
                    <div className="mt-3 px-3.5 py-2.5 rounded-xl border border-[#8bd7c7]/30 bg-white">
                        <p className="text-sm text-[#1e6b4e]">
                            Did you mean <strong>{otherSuggestion.suggestion.label}</strong>? It is already on the list above.
                        </p>
                        <div className="flex gap-3 mt-2">
                            <button
                                type="button"
                                onClick={acceptOtherSuggestion}
                                className="text-xs font-semibold text-[#1e6b4e] underline"
                            >
                                Yes, use that
                            </button>
                            <button
                                type="button"
                                onClick={keepOtherAsTyped}
                                className="text-xs font-medium text-[#546E5C] underline"
                            >
                                No, keep mine: “{otherSuggestion.text}”
                            </button>
                        </div>
                    </div>
                )}
            </div>

            {/* Due dates (2026-12-05): shown once she has raised a
                hand for doula or overnight-newborn care above.
                Doula work is booked by due date, not by weekday —
                this free-text window is what her profile states in
                the Availability section, once a family has endorsed
                her for that care. */}
            {(serviceInterests.includes('birth_doula') || serviceInterests.includes('postpartum_doula') || serviceInterests.includes('night_nurse')) && (
                <div className="mb-6">
                    <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                        {s.profileOfferings.dueWindowLabel}
                    </label>
                    <p className="text-xs text-[#546E5C] mb-3">
                        {s.profileOfferings.dueWindowNote}
                    </p>
                    <input
                        type="text"
                        value={dueWindow}
                        onChange={(e) => setDueWindow(e.target.value)}
                        placeholder={s.profileOfferings.dueWindowPlaceholder}
                        maxLength={60}
                        className="w-full px-4 py-2.5 border border-[#546E5C] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1E6B4E] focus:border-transparent text-sm"
                        aria-label={s.profileOfferings.dueWindowLabel}
                    />
                </div>
            )}

            {/* Doula paperwork (step 3, 2026-12-05): shown only
                when this caregiver has a doula or overnight
                offering (hasDoulaOffering). Unlike the interest
                chips above, these facts DO show on her profile —
                the note says so in as many words — because a family
                planning around Progyny or HSA/FSA money needs them
                before they reach out. Information only: the note
                also says Opeari never bills insurance. */}
            {hasDoulaOffering && (
                <div className="mb-6">
                    <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                        {s.doulaPaperwork.label}
                    </label>
                    <p className="text-xs text-[#546E5C] mb-3">
                        {s.doulaPaperwork.note}
                    </p>
                    <div className="flex flex-wrap gap-2">
                        {doulaPaperworkValues.map(value => (
                            <button
                                key={value}
                                type="button"
                                onClick={() => toggleDoulaPaperwork(value)}
                                className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${doulaPaperwork.includes(value)
                                    ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]'
                                    : 'bg-white text-[#546E5C] border-[#8bd7c7]/30 hover:border-[#8bd7c7]'
                                    }`}
                                aria-pressed={doulaPaperwork.includes(value)}
                                aria-label={`${s.doulaPaperwork.label}: ${doulaPaperworkLabels[value]}`}
                            >
                                {doulaPaperworkLabels[value]}
                            </button>
                        ))}
                    </div>
                </div>
            )}

            {/* Certifications */}
            <div className="mb-6">
                <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                    Certifications & Training
                </label>
                <p className="text-xs text-[#546E5C] mb-3">
                    Select all that apply.
                </p>
                <div className="flex flex-wrap gap-2">
                    {certificationOptions.map(cert => (
                        <button
                            key={cert}
                            type="button"
                            onClick={() => toggleCertification(cert)}
                            className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${certifications.includes(cert)
                                ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]'
                                : 'bg-white text-[#546E5C] border-[#8bd7c7]/30 hover:border-[#8bd7c7]'
                                }`}
                            aria-pressed={certifications.includes(cert)}
                            aria-label={`Certification: ${cert}`}
                        >
                            {cert}
                        </button>
                    ))}
                </div>
                {/* Proof on file (2026-12-03): one row per selected
                    certification. A certification appears on her
                    profile only with a document behind it; the file
                    itself is private — families see the words
                    "proof on file", never the document. */}
                {certifications.length > 0 && (
                    <div className="mt-4 space-y-2">
                        {certifications.map(cert => {
                            const key = certificationKeyOf(cert);
                            const doc = key ? proofDocs[key] : undefined;
                            const busy = !!key && proofBusyKey === key;
                            return (
                                <div key={cert} className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-[#8bd7c7]/30 bg-white">
                                    <span className="text-sm text-[#1e6b4e] font-medium">{certificationLabelOf(cert) || cert}</span>
                                    {doc ? (
                                        <span className="flex items-center gap-3 shrink-0">
                                            <span className="text-xs font-semibold text-[#1e6b4e]">Proof on file</span>
                                            <button
                                                type="button"
                                                onClick={() => handleProofRemove(cert)}
                                                disabled={busy}
                                                className="text-xs font-medium text-[#546E5C] hover:text-red-500 disabled:opacity-50"
                                            >
                                                {busy ? 'Removing...' : 'Remove'}
                                            </button>
                                        </span>
                                    ) : (
                                        <label className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border border-[#1e6b4e] text-[#1e6b4e] cursor-pointer hover:bg-[#d8f5e5]/50 ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
                                            {busy ? 'Adding...' : 'Add proof'}
                                            <input
                                                type="file"
                                                accept="application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif"
                                                className="hidden"
                                                aria-label={`Add proof for ${cert}`}
                                                onChange={(e) => {
                                                    handleProofUpload(cert, e.target.files?.[0] || null);
                                                    e.target.value = '';
                                                }}
                                            />
                                        </label>
                                    )}
                                </div>
                            );
                        })}
                        {proofError && (
                            <p className="text-xs text-[#9C4A1F]">{proofError}</p>
                        )}
                    </div>
                )}
                <p className="text-[10px] text-[#546E5C]/60 mt-2 italic">
                    A certification appears on your profile once its proof is on file. Files are private — families see only the words "proof on file", never the document.
                </p>
            </div>

            {/* Education */}
            <div className="mb-6">
                <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                    Education
                </label>
                <input
                    type="text"
                    value={education}
                    onChange={(e) => setEducation(e.target.value)}
                    placeholder="e.g., B.A. in Early Childhood Education"
                    className="w-full px-4 py-2.5 border border-[#546E5C] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1E6B4E] focus:border-transparent text-sm"
                    aria-label="Education background"
                />
            </div>

            {/* ── Your Preferences (preference intake, 2026-12-08) ──
                The standardized matching intake, in her own profile:
                the questions Breada used to ask by email, stored as
                structured data the concierge match reads. Every
                field is optional and skippable — an unanswered
                field simply means the walkthrough card keeps
                offering the section. Saved by the same shared
                "Save Profile" action as everything above. */}
            {prefs && (
                <div className="mb-6 mt-10 pt-8 border-t border-[#8bd7c7]/30">
                    <h3 className="text-lg font-bold text-[#1e6b4e] mb-1">Your Preferences</h3>
                    <p className="text-sm text-[#546E5C] mb-6">
                        Tell us what a good fit looks like for you. We use this to introduce you to families who match — and you always choose which opportunities to pursue.
                    </p>

                    {/* Where you'll work — cities */}
                    <div className="mb-6">
                        <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                            Cities You Cover
                        </label>
                        <p className="text-xs text-[#546E5C] mb-3">
                            Optional, in your own words — areas you are happy to work in. Your home ZIP and travel distance below are what matching uses; these names are profile context only. Families see these on your profile.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            {/* No curated city bubbles (2026-12-11): earlier
                                picks stay as removable chips, new areas are
                                free text below. */}
                            {prefs.preferredCities.map(city => (
                                <button
                                    key={city}
                                    type="button"
                                    onClick={() => updatePrefs({ preferredCities: prefs.preferredCities.filter(c => c !== city) })}
                                    className="px-3 py-1.5 rounded-full text-xs font-medium border bg-[#1e6b4e] text-white border-[#1e6b4e]"
                                    aria-pressed={true}
                                    aria-label={`Remove city: ${city}`}
                                    title="Tap to remove"
                                >
                                    {city} ×
                                </button>
                            ))}
                            {prefs.preferredCitiesCustom.map(city => (
                                <button
                                    key={city}
                                    type="button"
                                    onClick={() => updatePrefs({ preferredCitiesCustom: prefs.preferredCitiesCustom.filter(c => c !== city) })}
                                    className="px-3 py-1.5 rounded-full text-xs font-medium border bg-[#1e6b4e] text-white border-[#1e6b4e]"
                                    aria-pressed={true}
                                    aria-label={`Remove your added city: ${city}`}
                                    title="Tap to remove"
                                >
                                    {city} ×
                                </button>
                            ))}
                        </div>
                        <div className="flex gap-2 mt-3">
                            <input
                                type="text"
                                value={customCity}
                                onChange={(e) => setCustomCity(e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addCustomCity(); } }}
                                placeholder="Add another city"
                                maxLength={60}
                                className="flex-1 px-4 py-2.5 border border-[#546E5C] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1E6B4E] focus:border-transparent text-sm"
                                aria-label="Add another city you cover"
                            />
                            <button
                                type="button"
                                onClick={addCustomCity}
                                className="px-4 py-2.5 rounded-xl border border-[#1e6b4e] text-[#1e6b4e] text-sm font-semibold hover:bg-[#d8f5e5]/50"
                            >
                                Add
                            </button>
                        </div>
                    </div>

                    {/* How far you'll travel — the hard filter */}
                    <div className="mb-6">
                        <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                            How Far You&rsquo;ll Travel
                        </label>
                        <p className="text-xs text-[#546E5C] mb-3">
                            If you set this and we can calculate the distance (a precise location on file for both people, otherwise ZIP codes), families beyond it are flagged as outside your range when we review introductions. Unset or unknown distances are reviewed by a person, not excluded automatically.
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                            {TRAVEL_MILE_CHIPS.map(miles => (
                                <button
                                    key={miles}
                                    type="button"
                                    onClick={() => updatePrefs({ maxTravelMiles: prefs.maxTravelMiles === miles ? null : miles })}
                                    className={`px-3.5 py-2 rounded-full text-sm font-medium border transition-all ${prefs.maxTravelMiles === miles
                                        ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]'
                                        : 'bg-white text-[#546E5C] border-[#8bd7c7]/40 hover:border-[#8bd7c7]'
                                        }`}
                                    aria-pressed={prefs.maxTravelMiles === miles}
                                >
                                    {miles} miles
                                </button>
                            ))}
                            <span className="flex items-center gap-2 ml-1">
                                <input
                                    type="number"
                                    value={prefs.maxTravelMiles != null && !(TRAVEL_MILE_CHIPS as readonly number[]).includes(prefs.maxTravelMiles) ? prefs.maxTravelMiles : ''}
                                    onChange={(e) => {
                                        const n = e.target.value === '' ? null : Number(e.target.value);
                                        updatePrefs({ maxTravelMiles: n != null && !Number.isNaN(n) ? n : null });
                                    }}
                                    placeholder="Other"
                                    min="1"
                                    max="200"
                                    className="w-24 px-3 py-2 border border-[#546E5C] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1E6B4E] focus:border-transparent text-sm"
                                    aria-label="A different travel distance, in miles"
                                />
                                <span className="text-sm text-[#546E5C]">miles</span>
                            </span>
                        </div>
                    </div>

                    {/* Kinds of care you want */}
                    <div className="mb-6">
                        <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                            Kinds of Care You Want
                        </label>
                        <p className="text-xs text-[#546E5C] mb-3">
                            The arrangements you are open to. This helps us send you the right opportunities first.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            {ARRANGEMENT_TYPES.map(t => (
                                <button
                                    key={t.value}
                                    type="button"
                                    onClick={() => updatePrefs({ arrangementTypes: toggleListValue(prefs.arrangementTypes, t.value) })}
                                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${prefs.arrangementTypes.includes(t.value)
                                        ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]'
                                        : 'bg-white text-[#546E5C] border-[#8bd7c7]/30 hover:border-[#8bd7c7]'
                                        }`}
                                    aria-pressed={prefs.arrangementTypes.includes(t.value)}
                                    aria-label={`Kinds of care you want: ${t.label}`}
                                >
                                    {t.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Ages you love — the existing age_groups column
                        and AGE_GROUPS vocabulary, edited here for the
                        first time outside onboarding. */}
                    <div className="mb-6">
                        <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                            Ages You Love
                        </label>
                        <p className="text-xs text-[#546E5C] mb-3">
                            The ages you most enjoy caring for. Families see these on your profile.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            {AGE_GROUPS.map(g => (
                                <button
                                    key={g.value}
                                    type="button"
                                    onClick={() => setAgeGroups(prev => toggleListValue(prev, g.value))}
                                    className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${ageGroups.includes(g.value)
                                        ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]'
                                        : 'bg-white text-[#546E5C] border-[#8bd7c7]/30 hover:border-[#8bd7c7]'
                                        }`}
                                    aria-pressed={ageGroups.includes(g.value)}
                                    aria-label={`Ages you love: ${g.label}`}
                                >
                                    {g.label}
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Rates by family size — the 1-child rate is the
                        hourly rate above (one column, one truth);
                        these two extend it. */}
                    <div className="mb-6">
                        <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                            Your Rates by Family Size
                        </label>
                        <p className="text-xs text-[#546E5C] mb-3">
                            Your rates are always yours to set. Your rate for one child is the hourly rate you set above
                            {hourlyRate ? <> — currently <strong>${hourlyRate}/hr</strong></> : <> — add it under Hourly Rate above</>}.
                            Add the others here so families with more children know what to expect.
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {([
                                { label: '2 children', value: prefs.hourlyRate2Children, set: (n: number | null) => updatePrefs({ hourlyRate2Children: n }) },
                                { label: '3 or more children', value: prefs.hourlyRate3PlusChildren, set: (n: number | null) => updatePrefs({ hourlyRate3PlusChildren: n }) },
                            ] as const).map(field => (
                                <div key={field.label}>
                                    <span className="block text-xs font-bold text-[#546E5C] uppercase tracking-wide mb-2">{field.label}</span>
                                    <div className="relative w-full">
                                        <span aria-hidden="true" className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#546E5C] text-sm font-semibold pointer-events-none">$</span>
                                        <input
                                            type="number"
                                            value={field.value ?? ''}
                                            onChange={(e) => field.set(e.target.value === '' ? null : Number(e.target.value))}
                                            placeholder="30"
                                            className="w-full border border-[#546E5C] rounded-xl text-sm text-[#1e6b4e] focus:border-[#1e6b4e] focus:ring-1 focus:ring-[#1e6b4e]/20 focus:outline-none"
                                            style={{ paddingLeft: 34, paddingRight: 52, paddingTop: 10, paddingBottom: 10 }}
                                            aria-label={`Your hourly rate for ${field.label}`}
                                            min="0"
                                            max="300"
                                        />
                                        <span aria-hidden="true" className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#546E5C] text-sm pointer-events-none">/ hr</span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Ideal family — her words, shown on her profile */}
                    <div className="mb-6">
                        <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                            Your Ideal Family <span className="normal-case font-medium text-[#546E5C]">(optional)</span>
                        </label>
                        <p className="text-xs text-[#546E5C] mb-3">
                            Anything that makes a family a great fit for you. Families can see this on your profile.
                        </p>
                        <textarea
                            value={prefs.idealFamily}
                            onChange={(e) => updatePrefs({ idealFamily: e.target.value.slice(0, 500) })}
                            rows={3}
                            maxLength={500}
                            placeholder="e.g. A family in Torrance with one toddler, weekdays while the parents work from home."
                            className="w-full px-4 py-2.5 border border-[#546E5C] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1E6B4E] focus:border-transparent text-sm"
                            aria-label="Your ideal family"
                        />
                    </div>

                    {/* Prefer not to take on — matching-team only */}
                    <div className="mb-6">
                        <label className="block text-xs font-bold text-[#1e6b4e] uppercase tracking-wide mb-2">
                            Anything You&rsquo;d Rather Not Take On <span className="normal-case font-medium text-[#546E5C]">(optional)</span>
                        </label>
                        <p className="text-xs text-[#546E5C] mb-3">
                            Only our matching team sees this — it never appears on your profile. It helps us avoid introducing you to a family that is not right for you.
                        </p>
                        <textarea
                            value={prefs.preferNotToTakeOn}
                            onChange={(e) => updatePrefs({ preferNotToTakeOn: e.target.value.slice(0, 500) })}
                            rows={3}
                            maxLength={500}
                            placeholder="e.g. No overnight care, and no homes with large dogs."
                            className="w-full px-4 py-2.5 border border-[#546E5C] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1E6B4E] focus:border-transparent text-sm"
                            aria-label="Anything you'd rather not take on"
                        />
                    </div>

                    <p className="text-xs text-[#546E5C]">
                        Your certifications live just above, under Certifications &amp; Training — they appear on your profile once their proof is on file. Your weekly availability lives in the Availability tab.
                    </p>
                </div>
            )}

            {/* No save button here anymore (round 11): the Profile
                form's one "Save Profile" action persists these
                fields together with the rest of the profile — see
                the saverRef registration above. */}
        </div>
    );
}
