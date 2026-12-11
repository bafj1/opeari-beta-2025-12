import { useState, useEffect } from 'react';
import { Plus, Trash2, Edit2, Baby, Loader2, Check, ChevronDown } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useViewer } from '../../hooks/useViewer';
import { LEAVING_HOUSE_OPTIONS, weightLabel } from '../../lib/sitHelpers';

/** One structured allergy entry (kids.allergy_details, migration
 *  20261201001400) — severity + the family's safe/avoid words for
 *  one allergen. Additive beside allergies[] + allergy_notes: the
 *  note stays the family's free text, exactly as written. */
interface AllergyDetail {
    allergen: string;
    severity?: 'mild' | 'moderate' | 'severe' | null;
    safe_forms?: string | null;
    avoid_forms?: string | null;
    // Fix pass item 12: the family's OWN emergency plan, in their
    // words — watch_for + action_steps. Opeari prompts for these
    // and displays them verbatim; it never writes medical steps.
    watch_for?: string | null;
    action_steps?: string | null;
}

interface Kid {
    id: string;
    first_name: string;
    last_name: string;
    name: string;
    birth_year?: number | null;
    birth_month?: number | null;
    gender: string | null;
    notes: string | null;
    show_name?: boolean;
    display_name?: string | null;
    weight_range?: string | null;
    allergies?: string[];
    allergy_notes?: string | null;
    allergy_details?: AllergyDetail[] | null;
    allergies_answered_at?: string | null;
    pediatrician_name?: string | null;
    pediatrician_phone?: string | null;
    medication_notes?: string | null;
    medication_location?: string | null;
    feeding_type?: string | null;
    feeding_notes?: string | null;
    special_needs?: string | null;
    personality_notes?: string | null;
    nap_schedule?: string | null;
    leaving_house?: string | null;
    bedtime?: string | null;
    daily_routines?: string | null;
    favorite_foods?: string | null;
    birthday?: string | null;
}

const SEVERITY_OPTIONS: { value: 'mild' | 'moderate' | 'severe'; label: string }[] = [
    { value: 'mild', label: 'Mild' },
    { value: 'moderate', label: 'Moderate' },
    { value: 'severe', label: 'Severe — can cause anaphylaxis' },
];

const FEEDING_OPTIONS = [
    { value: '', label: 'Select...' },
    { value: 'breast_milk', label: 'Breast milk' },
    { value: 'formula', label: 'Formula' },
    { value: 'whole_milk', label: "Whole (cow's) milk" },
    { value: 'other', label: 'Other' },
];

const GENDER_OPTIONS = [
    { value: '', label: 'Prefer not to say' },
    { value: 'boy', label: 'Boy' },
    { value: 'girl', label: 'Girl' },
    { value: 'nonbinary', label: 'Nonbinary' },
];

// Walkthrough build: 10 lb bands (Breada's call, Dec 1 — the
// finer grain matches what a sitter actually needs to know about
// lifting and carrying). Stored values from the old 15 lb bands
// still render through weightLabel and survive an edit untouched
// (see the legacy chip in the picker below).
const WEIGHT_RANGES = [
    { id: 'under-10', label: 'Under 10 lbs' },
    { id: '10-20', label: '10–20 lbs' },
    { id: '20-30', label: '20–30 lbs' },
    { id: '30-40', label: '30–40 lbs' },
    { id: '40-50', label: '40–50 lbs' },
    { id: 'over-50', label: 'Over 50 lbs' },
];

// Must match FamilyStep's EXPECTING_TIMING_OPTIONS verbatim —
// these strings are stored as-is in members.expecting_timing by
// both the onboarding write (useOnboarding) and the editor below.
const EXPECTING_TIMING_OPTIONS = [
    'Within the next few months',
    'Later this year',
    'Early next year',
    'Just found out!'
];

const CHILD_ALLERGIES = [
    'Peanuts', 'Tree Nuts', 'Dairy', 'Eggs', 'Wheat/Gluten',
    'Soy', 'Fish', 'Shellfish', 'Sesame', 'Strawberries',
    'Latex', 'Bee Stings', 'Medications',
];

const NAP_OPTIONS = [
    { value: '', label: 'Select...' },
    { value: 'no_naps', label: 'No naps' },
    { value: '1_nap', label: '1 nap' },
    { value: '2_naps', label: '2 naps' },
    { value: '3_naps', label: '3 naps' },
    { value: '4_plus_naps', label: '4+ naps' },
    { value: 'varies', label: 'Varies / on demand' },
];

export default function KidsPanel() {
    const { viewer } = useViewer();
    const [kids, setKids] = useState<Kid[]>([]);
    const [loading, setLoading] = useState(true);
    const [editingKid, setEditingKid] = useState<Kid | null>(null);
    const [isAdding, setIsAdding] = useState(false);

    // Form state
    const [firstName, setFirstName] = useState('');
    const [lastName, setLastName] = useState('');
    const [birthMonth, setBirthMonth] = useState('');
    const [birthYear, setBirthYear] = useState('');
    const [gender, setGender] = useState('');
    const [notes, setNotes] = useState('');
    const [showName, setShowName] = useState(true);
    const [weightRange, setWeightRange] = useState('');
    const [allergies, setAllergies] = useState<string[]>([]);
    const [allergyNotes, setAllergyNotes] = useState('');
    const [allergyDetails, setAllergyDetails] = useState<Record<string, AllergyDetail>>({});
    const [otherAllergy, setOtherAllergy] = useState('');
    // Explicit "no known allergies" (2026-12-10 allergy truth): an
    // empty list alone is unanswered, never a green none.
    const [noKnownAllergies, setNoKnownAllergies] = useState(false);
    const [pediatricianName, setPediatricianName] = useState('');
    const [pediatricianPhone, setPediatricianPhone] = useState('');
    const [medicationNotes, setMedicationNotes] = useState('');
    const [medicationLocation, setMedicationLocation] = useState('');
    const [feedingType, setFeedingType] = useState('');
    const [feedingNotes, setFeedingNotes] = useState('');
    const [specialNeeds, setSpecialNeeds] = useState('');
    const [personalityNotes, setPersonalityNotes] = useState('');
    const [napSchedule, setNapSchedule] = useState('');
    const [leavingHouse, setLeavingHouse] = useState('');
    const [bedtime, setBedtime] = useState('');
    const [dailyRoutines, setDailyRoutines] = useState('');
    const [favoriteFoods, setFavoriteFoods] = useState('');

    // UI state
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
    const [openSection, setOpenSection] = useState<string | null>('health');

    useEffect(() => {
        if (viewer?.user?.id) fetchKids();
    }, [viewer?.user?.id]);

    // ── Expecting (2026-12-05 spec, Part 1) ─────────────────────
    // The walkthrough's children section is where a family views,
    // corrects, or removes the expecting state onboarding asked
    // about (members.expecting*, migration 20261205080000).
    // Guarded read — the walkthrough_state pattern: on an
    // un-migrated database the section simply doesn't render.
    // Never an error, never an invented state.
    const [expectingState, setExpectingState] = useState<{ expecting: boolean; timing: string; updatedAt: string | null } | null>(null);
    const [expectingSaving, setExpectingSaving] = useState(false);

    useEffect(() => {
        if (!viewer?.user?.id) return;
        let active = true;
        (async () => {
            try {
                const { data, error } = await supabase
                    .from('members')
                    .select('expecting, expecting_timing, expecting_updated_at')
                    .eq('id', viewer.user.id)
                    .maybeSingle();
                if (!active || error || !data) return;
                setExpectingState({
                    expecting: !!(data as any).expecting,
                    timing: (data as any).expecting_timing || '',
                    updatedAt: (data as any).expecting_updated_at || null,
                });
            } catch { /* un-migrated: section stays hidden */ }
        })();
        return () => { active = false; };
    }, [viewer?.user?.id]);

    // Staleness (the spec's 12-month rule): an expecting statement
    // older than 12 months reads as stale — the section says so
    // and asks the family to confirm, and any save re-stamps it.
    // Nothing ever turns the flag ON for a family, and stale never
    // silently turns it off either: the family's own words stand
    // until they change them.
    const expectingStale = !!expectingState?.expecting && !!expectingState.updatedAt &&
        (Date.now() - new Date(expectingState.updatedAt).getTime() > 365 * 24 * 60 * 60 * 1000);

    const saveExpecting = async (next: { expecting: boolean; timing: string }) => {
        if (!viewer?.user?.id) return;
        const prev = expectingState;
        setExpectingState({ expecting: next.expecting, timing: next.timing, updatedAt: new Date().toISOString() });
        setExpectingSaving(true);
        try {
            const { error } = await supabase
                .from('members')
                .update({
                    expecting: next.expecting,
                    expecting_timing: next.expecting ? (next.timing || null) : null,
                    expecting_updated_at: new Date().toISOString(),
                })
                .eq('id', viewer.user.id);
            if (error) throw error;
            setMessage({ type: 'success', text: 'Saved.' });
        } catch (err) {
            console.error('Error saving expecting state:', err);
            setExpectingState(prev);
            setMessage({ type: 'error', text: 'Could not save. Please try again.' });
        } finally {
            setExpectingSaving(false);
            setTimeout(() => setMessage(null), 3000);
        }
    };

    const fetchKids = async () => {
        try {
            setLoading(true);
            const { data, error } = await supabase
                .from('kids')
                .select('*')
                .eq('user_id', viewer?.user?.id)
                .order('created_at', { ascending: true });
            if (error) throw error;
            setKids(data || []);
        } catch (err) {
            console.error('Error fetching kids:', err);
        } finally {
            setLoading(false);
        }
    };

    const resetForm = () => {
        setFirstName('');
        setLastName('');
        setBirthMonth('');
        setBirthYear('');
        setGender('');
        setNotes('');
        setShowName(true);
        setWeightRange('');
        setAllergies([]);
        setAllergyNotes('');
        setAllergyDetails({});
        setOtherAllergy('');
        setNoKnownAllergies(false);
        setPediatricianName('');
        setPediatricianPhone('');
        setMedicationNotes('');
        setMedicationLocation('');
        setFeedingType('');
        setFeedingNotes('');
        setSpecialNeeds('');
        setPersonalityNotes('');
        setNapSchedule('');
        setLeavingHouse('');
        setBedtime('');
        setDailyRoutines('');
        setFavoriteFoods('');
        setEditingKid(null);
        setIsAdding(false);
        setOpenSection('health');
    };

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!viewer?.user?.id || !firstName.trim() || !birthYear) return;

        setSaving(true);
        try {
            const fullName = `${firstName.trim()} ${lastName.trim()}`.trim();

            // Structured entries ride only for allergens still
            // selected, and only when the family filled something
            // in — an untouched allergen writes no structure, so
            // the record stays exactly as free-text as it was.
            const structuredDetails: AllergyDetail[] = allergies
                .map(a => allergyDetails[a])
                .filter((d): d is AllergyDetail => !!d && !!(
                    d.severity || (d.safe_forms || '').trim() || (d.avoid_forms || '').trim()
                    || (d.watch_for || '').trim() || (d.action_steps || '').trim()
                ))
                .map(d => ({
                    allergen: d.allergen,
                    severity: d.severity || null,
                    safe_forms: (d.safe_forms || '').trim() || null,
                    avoid_forms: (d.avoid_forms || '').trim() || null,
                    watch_for: (d.watch_for || '').trim() || null,
                    action_steps: (d.action_steps || '').trim() || null,
                }));

            const payload: Record<string, any> = {
                user_id: viewer.user.id,
                first_name: firstName.trim(),
                last_name: lastName.trim(),
                name: fullName,
                birth_month: birthMonth ? parseInt(birthMonth) : null,
                birth_year: parseInt(birthYear),
                gender: gender || null,
                weight_range: weightRange || null,
                allergies: allergies,
                allergy_notes: allergyNotes || null,
                // Allergy stamp truth: a listed allergy/note or the
                // explicit "no known" box is an answer (stamp now);
                // clearing everything WITHOUT that box clears the
                // stamp too, so an old answer can never render as a
                // green "no known allergies" nobody just said.
                // Column ships with migration 20261210050000, applied
                // before this app deploy (PR #148 gate).
                allergies_answered_at: (allergies.length > 0 || allergyNotes.trim() || noKnownAllergies)
                    ? new Date().toISOString() : null,
                special_needs: specialNeeds || null,
                nap_schedule: napSchedule || null,
                leaving_house: leavingHouse || null,
                bedtime: bedtime || null,
                daily_routines: dailyRoutines || null,
                favorite_foods: favoriteFoods || null,
                personality_notes: personalityNotes || null,
                show_name: Boolean(showName),
                notes: notes || null,
            };

            // The structured/G-J/feeding columns arrive with
            // migration 20261201001400. Until it lands, a save that
            // names them would fail outright — so the new fields
            // ride a second attempt: full payload first, and on
            // error the legacy payload alone, so editing a child
            // never breaks on an un-migrated database.
            const structuredPayload: Record<string, any> = {
                ...payload,
                allergy_details: structuredDetails,
                pediatrician_name: pediatricianName.trim() || null,
                pediatrician_phone: pediatricianPhone.trim() || null,
                medication_notes: medicationNotes.trim() || null,
                medication_location: medicationLocation.trim() || null,
                feeding_type: feedingType || null,
                feeding_notes: feedingNotes.trim() || null,
            };

            console.log('KidsPanel save payload:', JSON.stringify(structuredPayload, null, 2));

            const writeKid = async (body: Record<string, any>) => editingKid
                ? supabase.from('kids').update(body).eq('id', editingKid.id)
                : supabase.from('kids').insert([body]);

            const { error } = await writeKid(structuredPayload);
            if (error) {
                const { error: legacyError } = await writeKid(payload);
                if (legacyError) throw legacyError;
            }

            await fetchKids();
            resetForm();
            setMessage({ type: 'success', text: editingKid ? 'Updated successfully.' : 'Child added.' });
            setTimeout(() => setMessage(null), 3000);
        } catch (err) {
            console.error('Error saving kid:', err);
            setMessage({ type: 'error', text: 'Failed to save. Please try again.' });
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!confirm('Are you sure you want to remove this child?')) return;
        try {
            const { error } = await supabase.from('kids').delete().eq('id', id);
            if (error) throw error;
            await fetchKids();
            setMessage({ type: 'success', text: 'Child removed.' });
            setTimeout(() => setMessage(null), 3000);
        } catch (err) {
            console.error('Error deleting kid:', err);
        }
    };

    const startEdit = (kid: Kid) => {
        setEditingKid(kid);
        // Split name into first/last if first_name not set
        if (kid.first_name) {
            setFirstName(kid.first_name);
            setLastName(kid.last_name || '');
        } else {
            const parts = (kid.name || '').split(' ');
            setFirstName(parts[0] || '');
            setLastName(parts.slice(1).join(' ') || '');
        }
        // Month and year hydrate independently: a wizard-created kid
        // carries a birth year with no month, and each field falls
        // back to the birthday only for the piece it is missing.
        if (kid.birth_month) {
            setBirthMonth(String(kid.birth_month).padStart(2, '0'));
        } else if (kid.birthday) {
            setBirthMonth(String(new Date(kid.birthday).getMonth() + 1).padStart(2, '0'));
        } else {
            setBirthMonth('');
        }
        if (kid.birth_year) {
            setBirthYear(String(kid.birth_year));
        } else if (kid.birthday) {
            setBirthYear(String(new Date(kid.birthday).getFullYear()));
        } else {
            setBirthYear('');
        }
        setGender(kid.gender || '');
        setNotes(kid.notes || '');
        setShowName(kid.show_name !== false);
        setWeightRange(kid.weight_range || '');
        setAllergies(kid.allergies || []);
        setAllergyNotes(kid.allergy_notes || '');
        setAllergyDetails(Object.fromEntries(
            (kid.allergy_details || []).map(d => [d.allergen, d]),
        ));
        setOtherAllergy('');
        setNoKnownAllergies(!(kid.allergies || []).length && !(kid.allergy_notes || '').trim() && !!kid.allergies_answered_at);
        setPediatricianName(kid.pediatrician_name || '');
        setPediatricianPhone(kid.pediatrician_phone || '');
        setMedicationNotes(kid.medication_notes || '');
        setMedicationLocation(kid.medication_location || '');
        setFeedingType(kid.feeding_type || '');
        setFeedingNotes(kid.feeding_notes || '');
        setSpecialNeeds(kid.special_needs || '');
        setPersonalityNotes(kid.personality_notes || '');
        setNapSchedule(kid.nap_schedule || '');
        setLeavingHouse(kid.leaving_house || '');
        setBedtime(kid.bedtime || '');
        setDailyRoutines(kid.daily_routines || '');
        setFavoriteFoods(kid.favorite_foods || '');
        setIsAdding(true);
        setOpenSection('health');
    };

    const calculateAge = (kid: Kid): string | null => {
        if (!kid.birth_month && !kid.birth_year && !kid.birthday) return null;
        let birthM: number;
        let birthY: number;
        if (kid.birth_month && kid.birth_year) {
            birthM = kid.birth_month;
            birthY = kid.birth_year;
        } else if (kid.birthday) {
            const d = new Date(kid.birthday);
            birthM = d.getMonth() + 1;
            birthY = d.getFullYear();
        } else {
            return null;
        }
        const now = new Date();
        const months = (now.getFullYear() - birthY) * 12 + (now.getMonth() + 1 - birthM);
        if (months < 0) return null;
        if (months < 12) return `${months}mo`;
        return `${Math.floor(months / 12)}y`;
    };

    // Styles
    const cardStyle = {
        padding: '24px',
        border: '2px solid rgba(139,215,199,0.3)',
        borderRadius: '20px',
        backgroundColor: 'white',
    };

    const inputStyle: React.CSSProperties = {
        width: '100%',
        padding: '12px 16px',
        border: '2px solid rgba(139,215,199,0.3)',
        borderRadius: '12px',
        fontSize: '14px',
        color: '#1E6B4E',
        fontFamily: 'Comfortaa, sans-serif',
        outline: 'none',
        backgroundColor: 'white',
    };

    const labelStyle: React.CSSProperties = {
        display: 'block',
        fontSize: '13px',
        fontWeight: 600,
        color: '#1E6B4E',
        marginBottom: '6px',
        fontFamily: 'Comfortaa, sans-serif',
    };

    const textareaStyle: React.CSSProperties = {
        ...inputStyle,
        resize: 'vertical' as const,
    };

    const genderColors: Record<string, { bg: string; text: string }> = {
        // Fix pass (Round 5 F-B1): the material blue/purple/pink
        // washes were off-palette. Brand washes only — mint for
        // boy, coral for girl, warm white/green for nonbinary.
        boy: { bg: 'rgba(139,215,199,0.30)', text: '#17573F' },
        male: { bg: 'rgba(139,215,199,0.30)', text: '#17573F' },
        girl: { bg: 'rgba(248,195,179,0.45)', text: '#7A3B24' },
        female: { bg: 'rgba(248,195,179,0.45)', text: '#7A3B24' },
        nonbinary: { bg: '#FFFAF5', text: '#1E6B4E' },
        'non-binary': { bg: '#FFFAF5', text: '#1E6B4E' },
        default: { bg: 'rgba(139,215,199,0.15)', text: '#1E6B4E' },
    };

    // Collapsible section header
    const SectionHeader = ({ id, title, subtitle }: { id: string; title: string; subtitle: string }) => (
        <button
            type="button"
            onClick={() => setOpenSection(openSection === id ? null : id)}
            style={{
                width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '14px 0', background: 'none', border: 'none', borderTop: '1px solid #e8efe8',
                cursor: 'pointer', fontFamily: 'Comfortaa, cursive', textAlign: 'left',
            }}
        >
            <div>
                <div style={{ fontSize: 14, fontWeight: 700, color: '#1E6B4E' }}>{title}</div>
                <div style={{ fontSize: 12, color: '#6b7f76', marginTop: 2 }}>{subtitle}</div>
            </div>
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none"
                style={{ transition: 'transform 0.2s', transform: openSection === id ? 'rotate(180deg)' : 'rotate(0)', flexShrink: 0 }}>
                <path d="M4.5 6.75L9 11.25L13.5 6.75" stroke="#6b7f76" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
        </button>
    );

    if (loading && !kids.length) {
        return (
            <div style={{ padding: '48px', textAlign: 'center', color: '#546E5C' }}>
                Loading...
            </div>
        );
    }

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', paddingBottom: '32px', maxWidth: '720px' }}>

            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                    <h2 style={{ fontSize: '20px', fontWeight: 700, color: '#1E6B4E', margin: 0 }}>Your Children</h2>
                    <p style={{ fontSize: '13px', color: '#546E5C', marginTop: '4px' }}>
                        Add your children so families can learn about your household
                    </p>
                </div>
                {!isAdding && (
                    <button
                        onClick={() => setIsAdding(true)}
                        style={{
                            display: 'flex', alignItems: 'center', gap: '8px',
                            padding: '10px 20px', backgroundColor: '#1E6B4E', color: 'white',
                            border: 'none', borderRadius: '50px', fontWeight: 600,
                            fontSize: '14px', fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer',
                        }}
                    >
                        <Plus size={16} />
                        Add Child
                    </button>
                )}
            </div>

            {/* Success/Error Message */}
            {message && (
                <div style={{
                    padding: '12px 16px', borderRadius: '12px',
                    backgroundColor: message.type === 'success' ? 'rgba(139,215,199,0.15)' : 'rgba(224,122,95,0.1)',
                    color: message.type === 'success' ? '#1E6B4E' : '#9C4A1F',
                    fontSize: '13px', fontWeight: 500,
                }}>
                    {message.text}
                </div>
            )}

            {/* Add/Edit Form */}
            {isAdding && (
                <div style={{
                    ...cardStyle,
                    backgroundColor: 'rgba(139,215,199,0.05)',
                    border: '2px solid rgba(139,215,199,0.3)',
                }}>
                    <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#1E6B4E', margin: '0 0 16px' }}>
                        {editingKid ? 'Edit Child' : 'Add a Child'}
                    </h3>
                    <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

                        {/* ═══ SECTION 1: THE BASICS (always visible) ═══ */}

                        {/* First Name / Last Name */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                            <div>
                                <label style={labelStyle}>First Name</label>
                                <input
                                    required
                                    type="text"
                                    value={firstName}
                                    onChange={e => setFirstName(e.target.value)}
                                    placeholder="First name"
                                    style={inputStyle}
                                />
                            </div>
                            <div>
                                <label style={labelStyle}>Last Name</label>
                                <input
                                    type="text"
                                    value={lastName}
                                    onChange={e => setLastName(e.target.value)}
                                    placeholder="Last name (optional)"
                                    style={inputStyle}
                                />
                            </div>
                        </div>

                        {/* Birthday (Month + Year) + Gender */}
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
                            <div>
                                <label style={labelStyle}>Birth Month</label>
                                <select value={birthMonth} onChange={e => setBirthMonth(e.target.value)} style={inputStyle}>
                                    <option value="">Month</option>
                                    {['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
                                        .map((m, i) => (
                                            <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>
                                        ))}
                                </select>
                            </div>
                            <div>
                                <label style={labelStyle}>Birth Year</label>
                                <select required value={birthYear} onChange={e => setBirthYear(e.target.value)} style={inputStyle}>
                                    <option value="">Year</option>
                                    {Array.from({ length: 18 }, (_, i) => new Date().getFullYear() - i).map(y => (
                                        <option key={y} value={y}>{y}</option>
                                    ))}
                                </select>
                            </div>
                            <div>
                                <label style={labelStyle}>Gender (optional)</label>
                                <select value={gender} onChange={e => setGender(e.target.value)} style={inputStyle}>
                                    {GENDER_OPTIONS.map(opt => (
                                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        {/* Weight Range */}
                        <div>
                            <label style={labelStyle}>Weight Range (optional)</label>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                {/* A value stored under the old 15 lb
                                    bands keeps its own chip until the
                                    parent picks a new band — an edit
                                    never silently re-bands a child. */}
                                {weightRange && !WEIGHT_RANGES.some(wr => wr.id === weightRange) && (
                                    <button
                                        type="button"
                                        onClick={() => setWeightRange('')}
                                        style={{
                                            padding: '6px 14px', borderRadius: '20px',
                                            border: '1.5px solid #1E6B4E',
                                            backgroundColor: '#d8f5e5',
                                            color: '#1E6B4E', fontSize: '12px',
                                            fontWeight: 600,
                                            cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                        }}
                                    >
                                        {weightLabel(weightRange)}
                                    </button>
                                )}
                                {WEIGHT_RANGES.map(wr => (
                                    <button
                                        key={wr.id}
                                        type="button"
                                        onClick={() => setWeightRange(weightRange === wr.id ? '' : wr.id)}
                                        style={{
                                            padding: '6px 14px', borderRadius: '20px',
                                            border: `1.5px solid ${weightRange === wr.id ? '#1E6B4E' : 'rgba(139,215,199,0.3)'}`,
                                            backgroundColor: weightRange === wr.id ? '#d8f5e5' : 'white',
                                            color: '#1E6B4E', fontSize: '12px',
                                            fontWeight: weightRange === wr.id ? 600 : 400,
                                            cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                        }}
                                    >
                                        {wr.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Show Name Toggle */}
                        <div className="flex items-center justify-between mt-1 pt-3 border-t border-[#8bd7c7]/10">
                            <div>
                                <p className="text-sm font-medium text-[#1e6b4e]">Show name on profile</p>
                                <p className="text-xs text-[#546E5C]">Others will see &quot;{firstName ? firstName[0] : 'C'}.&quot; instead of the full name</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowName(!showName)}
                                className={`relative w-10 h-6 rounded-full transition-colors ${showName ? 'bg-[#1e6b4e]' : 'bg-gray-300'}`}
                                aria-label="Toggle name display"
                            >
                                <div className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${showName ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
                            </button>
                        </div>

                        {/* ═══ SECTION 2: HEALTH & SAFETY (collapsible) ═══ */}
                        <SectionHeader id="health" title="Health and Safety" subtitle="Allergies, special needs, and medical info" />
                        {openSection === 'health' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingBottom: 8 }}>
                                {/* Allergies */}
                                <div>
                                    <label style={labelStyle}>Allergies (optional)</label>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                                        {CHILD_ALLERGIES.map(allergy => (
                                            <button
                                                key={allergy}
                                                type="button"
                                                onClick={() => { setNoKnownAllergies(false); setAllergies(prev =>
                                                    prev.includes(allergy)
                                                        ? prev.filter(a => a !== allergy)
                                                        : [...prev, allergy]
                                                ); }}
                                                style={{
                                                    padding: '5px 12px', borderRadius: '20px',
                                                    border: `1.5px solid ${allergies.includes(allergy) ? '#FCD34D' : 'rgba(139,215,199,0.3)'}`,
                                                    backgroundColor: allergies.includes(allergy) ? '#FEF3C7' : 'white',
                                                    color: allergies.includes(allergy) ? '#92400E' : '#546E5C',
                                                    fontSize: '11px',
                                                    fontWeight: allergies.includes(allergy) ? 600 : 400,
                                                    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                                }}
                                            >
                                                {allergy}
                                            </button>
                                        ))}
                                        {allergies.filter(a => !CHILD_ALLERGIES.includes(a)).map(allergy => (
                                            <button
                                                key={allergy}
                                                type="button"
                                                onClick={() => { setNoKnownAllergies(false); setAllergies(prev => prev.filter(a => a !== allergy)); }}
                                                style={{
                                                    padding: '5px 12px', borderRadius: '20px',
                                                    border: '1.5px solid #FCD34D',
                                                    backgroundColor: '#FEF3C7',
                                                    color: '#92400E',
                                                    fontSize: '11px',
                                                    fontWeight: 600,
                                                    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                                }}
                                            >
                                                {allergy} ×
                                            </button>
                                        ))}
                                    </div>
                                    {/* A family's own allergen, in their
                                        own words — stored and shown
                                        verbatim, never rewritten. */}
                                    <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
                                        <input
                                            type="text"
                                            value={otherAllergy}
                                            onChange={e => setOtherAllergy(e.target.value)}
                                            placeholder="Other allergen (your words)"
                                            style={{ ...inputStyle, flex: 1 }}
                                        />
                                        <button
                                            type="button"
                                            disabled={!otherAllergy.trim() || allergies.some(a => a.toLowerCase() === otherAllergy.trim().toLowerCase())}
                                            onClick={() => {
                                                setNoKnownAllergies(false);
                                                setAllergies(prev => [...prev, otherAllergy.trim()]);
                                                setOtherAllergy('');
                                            }}
                                            style={{
                                                padding: '10px 18px', border: '2px solid rgba(139,215,199,0.5)',
                                                borderRadius: '50px', color: '#1E6B4E', fontWeight: 600,
                                                fontSize: '13px', fontFamily: 'Comfortaa, sans-serif',
                                                backgroundColor: 'transparent', cursor: 'pointer', flexShrink: 0,
                                            }}
                                        >
                                            Add
                                        </button>
                                    </div>

                                    {/* Structured detail per allergen —
                                        all optional, all skippable. The
                                        severity + safe/avoid forms are
                                        what let the care page show a
                                        clear line (and, at Severe, the
                                        emergency plan) instead of prose
                                        a sitter has to interpret. */}
                                    {allergies.map(allergy => {
                                        const detail = allergyDetails[allergy] || { allergen: allergy };
                                        const setDetail = (patch: Partial<AllergyDetail>) =>
                                            setAllergyDetails(prev => ({
                                                ...prev,
                                                [allergy]: { ...(prev[allergy] || { allergen: allergy }), ...patch },
                                            }));
                                        return (
                                            <div key={allergy} style={{
                                                border: '1.5px solid rgba(248,195,179,0.7)', borderRadius: '14px',
                                                padding: '12px 14px', marginBottom: '10px', backgroundColor: '#FFFAF5',
                                            }}>
                                                <p style={{ fontSize: '13px', fontWeight: 700, color: '#7A3B24', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif' }}>
                                                    {allergy}
                                                </p>
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' }}>
                                                    {SEVERITY_OPTIONS.map(opt => (
                                                        <button
                                                            key={opt.value}
                                                            type="button"
                                                            onClick={() => setDetail({ severity: detail.severity === opt.value ? null : opt.value })}
                                                            style={{
                                                                padding: '5px 12px', borderRadius: '20px',
                                                                border: `1.5px solid ${detail.severity === opt.value ? '#F8C3B3' : 'rgba(139,215,199,0.3)'}`,
                                                                backgroundColor: detail.severity === opt.value ? '#F8C3B3' : 'white',
                                                                color: detail.severity === opt.value ? '#7A3B24' : '#546E5C',
                                                                fontSize: '11px',
                                                                fontWeight: detail.severity === opt.value ? 600 : 400,
                                                                cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                                            }}
                                                        >
                                                            {opt.label}
                                                        </button>
                                                    ))}
                                                </div>
                                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                                                    <div>
                                                        <label style={{ ...labelStyle, fontSize: '12px' }}>Forms to avoid</label>
                                                        <input
                                                            type="text"
                                                            value={detail.avoid_forms || ''}
                                                            onChange={e => setDetail({ avoid_forms: e.target.value })}
                                                            placeholder="e.g. scrambled, fried"
                                                            style={inputStyle}
                                                        />
                                                    </div>
                                                    <div>
                                                        <label style={{ ...labelStyle, fontSize: '12px' }}>Safe forms (ok to eat)</label>
                                                        <input
                                                            type="text"
                                                            value={detail.safe_forms || ''}
                                                            onChange={e => setDetail({ safe_forms: e.target.value })}
                                                            placeholder="e.g. baked in muffins, cakes"
                                                            style={inputStyle}
                                                        />
                                                    </div>
                                                </div>
                                                {/* Item 12: the family's own plan.
                                                    Shown for moderate/severe (or once
                                                    started). Opeari prompts; the
                                                    family writes; the sitter reads
                                                    the family's words. */}
                                                {(detail.severity === 'moderate' || detail.severity === 'severe' || (detail.watch_for || '').trim() || (detail.action_steps || '').trim()) ? (
                                                    <div style={{ marginTop: '12px', borderTop: '1px dashed rgba(248,195,179,0.8)', paddingTop: '10px' }}>
                                                        <div style={{ marginBottom: '10px' }}>
                                                            <label style={{ ...labelStyle, fontSize: '12px' }}>What should the sitter watch for?</label>
                                                            <textarea
                                                                value={detail.watch_for || ''}
                                                                onChange={e => setDetail({ watch_for: e.target.value })}
                                                                placeholder="In your words — the signs you would want noticed right away."
                                                                rows={2}
                                                                style={{ ...inputStyle, resize: 'vertical' }}
                                                            />
                                                        </div>
                                                        <div>
                                                            <label style={{ ...labelStyle, fontSize: '12px' }}>What should the sitter do?</label>
                                                            <textarea
                                                                value={detail.action_steps || ''}
                                                                onChange={e => setDetail({ action_steps: e.target.value })}
                                                                placeholder="In your words — the steps you want followed, exactly."
                                                                rows={2}
                                                                style={{ ...inputStyle, resize: 'vertical' }}
                                                            />
                                                        </div>
                                                        <p style={{ fontSize: '11.5px', color: '#546E5C', lineHeight: 1.5, margin: '8px 0 0' }}>
                                                            Your words here are what your sitter sees. If your pediatrician has given you a FARE Emergency Care Plan, copy from it — it is the source to trust.
                                                        </p>
                                                    </div>
                                                ) : null}
                                            </div>
                                        );
                                    })}

                                    <label style={{ ...labelStyle, marginTop: '4px' }}>Anything else about allergies (optional)</label>
                                    <textarea
                                        value={allergyNotes}
                                        onChange={e => { setNoKnownAllergies(false); setAllergyNotes(e.target.value); }}
                                        placeholder="In your own words — shown to your sitter exactly as you write it."
                                        rows={2}
                                        spellCheck={true}
                                        style={textareaStyle}
                                    />
                                    {allergies.length === 0 && !allergyNotes.trim() && (
                                        <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 10, cursor: 'pointer' }}>
                                            <input type="checkbox" checked={noKnownAllergies}
                                                onChange={e => setNoKnownAllergies(e.target.checked)}
                                                style={{ marginTop: 3, accentColor: '#1E6B4E' }} />
                                            <span style={{ fontSize: 13.5, color: '#2F3E34', lineHeight: 1.5 }}>
                                                No known allergies. Leave this unticked if you have not answered yet — we will ask before a care request is sent, and never guess.
                                            </span>
                                        </label>
                                    )}
                                </div>

                                {/* Pediatrician (G-J) */}
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                                    <div>
                                        <label style={labelStyle}>Pediatrician (optional)</label>
                                        <input
                                            type="text"
                                            value={pediatricianName}
                                            onChange={e => setPediatricianName(e.target.value)}
                                            placeholder="Dr. name / practice"
                                            style={inputStyle}
                                        />
                                    </div>
                                    <div>
                                        <label style={labelStyle}>Pediatrician phone (optional)</label>
                                        <input
                                            type="tel"
                                            value={pediatricianPhone}
                                            onChange={e => setPediatricianPhone(e.target.value)}
                                            placeholder="(310) 555-0100"
                                            style={inputStyle}
                                        />
                                    </div>
                                </div>

                                {/* Medication + where it lives (G-J) */}
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                                    <div>
                                        <label style={labelStyle}>Medication (optional)</label>
                                        <input
                                            type="text"
                                            value={medicationNotes}
                                            onChange={e => setMedicationNotes(e.target.value)}
                                            placeholder="e.g. EpiPen Jr, two-pack"
                                            style={inputStyle}
                                        />
                                    </div>
                                    <div>
                                        <label style={labelStyle}>Where it is (optional)</label>
                                        <input
                                            type="text"
                                            value={medicationLocation}
                                            onChange={e => setMedicationLocation(e.target.value)}
                                            placeholder="e.g. kitchen drawer by the fridge"
                                            style={inputStyle}
                                        />
                                    </div>
                                </div>

                                {/* Special Needs */}
                                <div>
                                    <label style={labelStyle}>Special Needs (optional)</label>
                                    <textarea
                                        value={specialNeeds}
                                        onChange={e => setSpecialNeeds(e.target.value)}
                                        placeholder="Any diagnoses, therapies, or accommodations caregivers should be aware of..."
                                        rows={2}
                                        spellCheck={true}
                                        style={textareaStyle}
                                    />
                                </div>

                                {/* Emergency contact reference */}
                                <p style={{ fontSize: 12, color: '#6b7f76', fontFamily: 'Comfortaa, cursive', margin: 0 }}>
                                    Family emergency contact is managed in your Profile settings.
                                </p>
                            </div>
                        )}

                        {/* ═══ SECTION 3: CARE DETAILS (collapsible) ═══ */}
                        <SectionHeader id="care" title="Care Details" subtitle="Routines, meals, and personality" />
                        {openSection === 'care' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 16, paddingBottom: 8 }}>
                                {/* Nap Schedule */}
                                <div>
                                    <label style={labelStyle}>Nap Schedule (optional)</label>
                                    <select value={napSchedule} onChange={e => setNapSchedule(e.target.value)} style={inputStyle}>
                                        {NAP_OPTIONS.map(opt => (
                                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                                        ))}
                                    </select>
                                </div>

                                {/* Feeding (under-2s): what the family
                                    actually feeds — milk is confirmed
                                    here, never assumed. */}
                                <div>
                                    <label style={labelStyle}>Feeding, for under-2s (optional)</label>
                                    <select value={feedingType} onChange={e => setFeedingType(e.target.value)} style={inputStyle}>
                                        {FEEDING_OPTIONS.map(opt => (
                                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                                        ))}
                                    </select>
                                    <input
                                        type="text"
                                        value={feedingNotes}
                                        onChange={e => setFeedingNotes(e.target.value)}
                                        placeholder="Brand, amounts, how often — in your words"
                                        style={{ ...inputStyle, marginTop: '8px' }}
                                    />
                                </div>

                                {/* Leaving the house */}
                                <div>
                                    <label style={labelStyle}>Leaving the house</label>
                                    <select value={leavingHouse} onChange={e => setLeavingHouse(e.target.value)} style={inputStyle}>
                                        <option value="">Select...</option>
                                        {LEAVING_HOUSE_OPTIONS.map(opt => (
                                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                                        ))}
                                    </select>
                                    <p style={{ fontSize: 12, color: '#546E5C', margin: '6px 0 0' }}>
                                        What a sitter may do with your child — shown in the care details.
                                    </p>
                                </div>

                                {/* Bedtime */}
                                <div>
                                    <label style={labelStyle}>Bedtime (optional)</label>
                                    <input
                                        type="text"
                                        value={bedtime}
                                        onChange={e => setBedtime(e.target.value)}
                                        placeholder="e.g. 7:30 PM"
                                        style={inputStyle}
                                    />
                                </div>

                                {/* Daily Routines */}
                                <div>
                                    <label style={labelStyle}>Daily Routines (optional)</label>
                                    <textarea
                                        value={dailyRoutines}
                                        onChange={e => setDailyRoutines(e.target.value)}
                                        placeholder="Anything a caregiver should know about their typical day..."
                                        rows={2}
                                        spellCheck={true}
                                        style={textareaStyle}
                                    />
                                </div>

                                {/* Favorite Foods */}
                                <div>
                                    <label style={labelStyle}>Favorite Foods (optional)</label>
                                    <textarea
                                        value={favoriteFoods}
                                        onChange={e => setFavoriteFoods(e.target.value)}
                                        placeholder="Favorite meals, snacks, comfort foods..."
                                        rows={2}
                                        spellCheck={true}
                                        style={textareaStyle}
                                    />
                                </div>

                                {/* Personality Notes */}
                                <div>
                                    <label style={labelStyle}>Personality Notes (optional)</label>
                                    <textarea
                                        value={personalityNotes}
                                        onChange={e => setPersonalityNotes(e.target.value)}
                                        placeholder="E.g., Loves dinosaurs, shy around new people, very active..."
                                        rows={2}
                                        spellCheck={true}
                                        style={textareaStyle}
                                    />
                                </div>

                                {/* General Notes */}
                                <div>
                                    <label style={labelStyle}>Additional Notes (optional)</label>
                                    <textarea
                                        value={notes}
                                        onChange={e => setNotes(e.target.value)}
                                        placeholder="Anything else a caregiver should know..."
                                        rows={2}
                                        spellCheck={true}
                                        style={textareaStyle}
                                    />
                                </div>
                            </div>
                        )}

                        {/* Buttons */}
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', paddingTop: '8px' }}>
                            <button
                                type="button"
                                onClick={resetForm}
                                style={{
                                    padding: '10px 20px', border: '2px solid rgba(139,215,199,0.5)',
                                    borderRadius: '50px', color: '#1E6B4E', fontWeight: 600,
                                    fontSize: '14px', fontFamily: 'Comfortaa, sans-serif',
                                    backgroundColor: 'transparent', cursor: 'pointer',
                                }}
                            >
                                Cancel
                            </button>
                            <button
                                type="submit"
                                disabled={saving || !firstName.trim() || !birthYear}
                                style={{
                                    display: 'flex', alignItems: 'center', gap: '8px',
                                    padding: '10px 24px', backgroundColor: '#1E6B4E', color: 'white',
                                    border: 'none', borderRadius: '50px', fontWeight: 600,
                                    fontSize: '14px', fontFamily: 'Comfortaa, sans-serif',
                                    cursor: saving ? 'not-allowed' : 'pointer',
                                    opacity: (saving || !firstName.trim() || !birthYear) ? 0.5 : 1,
                                }}
                            >
                                {saving && <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} />}
                                {saving ? 'Saving...' : editingKid ? 'Save Changes' : 'Add Child'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* Kids List */}
            {kids.length > 0 ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {kids.map(kid => {
                        const age = calculateAge(kid);
                        const gc = genderColors[kid.gender || 'default'] || genderColors.default;
                        const displayFirstName = kid.first_name || kid.name?.split(' ')[0] || '?';

                        return (
                            <div
                                key={kid.id}
                                style={{
                                    ...cardStyle,
                                    display: 'flex', alignItems: 'center', gap: '16px', padding: '16px 20px',
                                }}
                            >
                                {/* Avatar */}
                                <div style={{
                                    width: '48px', height: '48px', borderRadius: '50%',
                                    backgroundColor: gc.bg, display: 'flex',
                                    alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                                }}>
                                    <span style={{ fontSize: '20px', fontWeight: 700, color: gc.text }}>
                                        {displayFirstName.charAt(0).toUpperCase()}
                                    </span>
                                </div>

                                {/* Info */}
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                        <span style={{ fontSize: '16px', fontWeight: 600, color: '#1E6B4E' }}>
                                            {kid.show_name !== false
                                                ? (kid.first_name ? `${kid.first_name} ${kid.last_name || ''}`.trim() : kid.name)
                                                : `${displayFirstName.charAt(0).toUpperCase()}.`
                                            }
                                        </span>
                                        {age && (
                                            <span style={{
                                                padding: '2px 10px', borderRadius: '12px',
                                                backgroundColor: gc.bg, color: gc.text,
                                                fontSize: '12px', fontWeight: 600,
                                            }}>
                                                {age}
                                            </span>
                                        )}
                                        {kid.gender && (
                                            <span style={{
                                                padding: '2px 10px', borderRadius: '12px',
                                                backgroundColor: gc.bg, color: gc.text,
                                                fontSize: '12px', fontWeight: 500, textTransform: 'capitalize',
                                            }}>
                                                {kid.gender}
                                            </span>
                                        )}
                                    </div>
                                    {kid.notes && (
                                        <p style={{
                                            fontSize: '13px', color: '#546E5C', marginTop: '4px',
                                            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                        }}>
                                            {kid.notes}
                                        </p>
                                    )}
                                </div>

                                {/* Actions */}
                                <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                                    <button
                                        onClick={() => startEdit(kid)}
                                        style={{
                                            padding: '8px', border: 'none', backgroundColor: 'transparent',
                                            cursor: 'pointer', borderRadius: '8px', color: '#546E5C',
                                        }}
                                        title="Edit"
                                    >
                                        <Edit2 size={16} />
                                    </button>
                                    <button
                                        onClick={() => handleDelete(kid.id)}
                                        style={{
                                            padding: '8px', border: 'none', backgroundColor: 'transparent',
                                            cursor: 'pointer', borderRadius: '8px', color: '#546E5C',
                                        }}
                                        title="Remove"
                                    >
                                        <Trash2 size={16} />
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : !isAdding ? (
                <div style={{
                    ...cardStyle,
                    textAlign: 'center', padding: '48px 24px',
                    border: '2px dashed rgba(139,215,199,0.3)',
                    backgroundColor: 'rgba(139,215,199,0.03)',
                }}>
                    <Baby size={32} color="#8bd7c7" style={{ margin: '0 auto 12px' }} />
                    <p style={{ fontSize: '15px', fontWeight: 600, color: '#1E6B4E', margin: '0 0 4px' }}>
                        No children added yet
                    </p>
                    <p style={{ fontSize: '13px', color: '#546E5C', margin: '0 0 16px' }}>
                        Add your children so connected families can learn about your household
                    </p>
                    <button
                        onClick={() => setIsAdding(true)}
                        style={{
                            display: 'inline-flex', alignItems: 'center', gap: '8px',
                            padding: '10px 24px', backgroundColor: '#1E6B4E', color: 'white',
                            border: 'none', borderRadius: '50px', fontWeight: 600,
                            fontSize: '14px', fontFamily: 'Comfortaa, sans-serif', cursor: 'pointer',
                        }}
                    >
                        <Plus size={16} />
                        Add Your First Child
                    </button>
                </div>
            ) : null}

            {/* Expecting — the edit path for the state onboarding
                asked about (2026-12-05 spec, Part 1). Renders only
                when the guarded read found the columns. Same words
                as the onboarding question, so the family recognizes
                exactly what they're correcting; turning it off here
                is the removal path, and it sticks. */}
            {expectingState && (
                <div style={{ ...cardStyle }}>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', cursor: 'pointer' }}>
                        <input
                            type="checkbox"
                            checked={expectingState.expecting}
                            disabled={expectingSaving}
                            onChange={e => saveExpecting({ expecting: e.target.checked, timing: expectingState.timing })}
                            style={{ position: 'absolute', width: '1px', height: '1px', opacity: 0 }}
                        />
                        <span aria-hidden="true" style={{
                            flexShrink: 0, width: '20px', height: '20px', borderRadius: '6px', marginTop: '1px',
                            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            backgroundColor: expectingState.expecting ? '#1E6B4E' : 'white',
                            border: expectingState.expecting ? '2px solid #1E6B4E' : '2px solid rgba(139,215,199,0.6)',
                        }}>
                            {expectingState.expecting && <Check size={14} color="#fff" />}
                        </span>
                        <span>
                            <span style={{ display: 'block', fontSize: '15px', fontWeight: 600, color: '#1E6B4E' }}>We&rsquo;re expecting</span>
                            <span style={{ display: 'block', fontSize: '13px', color: '#546E5C', marginTop: '2px' }}>This helps us match you with families at similar stages</span>
                            <span style={{ display: 'block', fontSize: '12px', color: '#1E6B4E', marginTop: '2px' }}>We&rsquo;ll include you in future matching once baby arrives</span>
                        </span>
                    </label>
                    {expectingStale && (
                        <p style={{ fontSize: '12.5px', color: '#9C4A1F', margin: '10px 0 0' }}>
                            You told us this over a year ago — if it has changed, update it here so we plan with the right timing.
                        </p>
                    )}
                    {expectingState.expecting && (
                        <div style={{ marginTop: '16px' }}>
                            <label style={labelStyle} htmlFor="expecting-timing-settings">When is baby arriving?</label>
                            <p style={{ fontSize: '12px', color: '#546E5C', margin: '0 0 8px' }}>This helps us plan for future nanny shares or playgroups matching your timeline.</p>
                            <div style={{ position: 'relative' }}>
                                <select
                                    id="expecting-timing-settings"
                                    value={expectingState.timing}
                                    disabled={expectingSaving}
                                    onChange={e => saveExpecting({ expecting: true, timing: e.target.value })}
                                    style={{ ...inputStyle, appearance: 'none', paddingRight: '36px' }}
                                >
                                    <option value="" disabled>Select one...</option>
                                    {EXPECTING_TIMING_OPTIONS.map(d => <option key={d} value={d}>{d}</option>)}
                                </select>
                                <ChevronDown size={16} color="#546E5C" style={{ position: 'absolute', right: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

