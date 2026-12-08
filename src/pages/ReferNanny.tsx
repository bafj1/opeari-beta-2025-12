import { useEffect, useState } from 'react';
import { AlertCircle, ChevronDown } from 'lucide-react';
import { strings, useLang } from '../lib/i18n';
import { EmptyPear } from '../components/Dashboard/homeChrome';

// ── Refer a Caretaker (Batch 4; quick door 2026-12-03;
//    renamed from Refer a Nanny 2026-12-05 — the page lives at
//    /refer-a-caretaker now, and /refer-a-nanny 301-redirects to it
//    so every link already in the wild keeps working) ─────────────
// The public half of the referral link flow. A parent who agreed
// to refer her nanny opens the link she was sent (her details
// prefilled by the token, resolved server-side) and completes a
// referral. (2026-12-03, the quick door: the two warmest referrers
// ever both bypassed the full form — one chose a phone call, one
// DM'd the contact — and the referral table sat at zero. So the
// page now leads with the 20-second core: her name, separate phone
// and email prompts (either one is enough), the referrer's name,
// and an optional sentence or two in the referrer's own words.
// Everything else — how long, which ages, the strength tags, and
// the referrer's own contact details — lives in a collapsed
// "Add more detail" section and submits exactly as before when
// filled. One form, one submission path.)
//
// The guards live server-side (submit-referral + migrations
// 20261201002100, 20261203002700, 20261203003000) and this page
// honors them in what it promises: the referral is invisible until
// the nanny joins and is approved; her email carries the tags,
// never the note; joining is her choice — a referral never creates
// an account. No login: the link token (when present) is the only
// credential, and the form works without one too.

const TAG_DEFS = [
    { key: 'on_time', labelKey: 'tagOnTime' },
    { key: 'great_updates', labelKey: 'tagGreatUpdates' },
    { key: 'followed_plan', labelKey: 'tagFollowedPlan' },
    { key: 'warm_with_kids', labelKey: 'tagWarmWithKids' },
    { key: 'calm_under_pressure', labelKey: 'tagCalmUnderPressure' },
    { key: 'left_tidy', labelKey: 'tagLeftTidy' },
] as const;

// Caretaker services step 3 (2026-12-05): the doula tag set. When
// the kinds of care selected above include a doula kind (birth,
// postpartum, overnight newborn), the strengths question speaks
// that work's vocabulary — newborns, feeding, sleep, recovery —
// instead of the childcare set. The two sets union when both
// kinds are selected; pet care alone keeps the childcare set.
const DOULA_TAG_DEFS = [
    { key: 'newborn_care', labelKey: 'tagDoulaNewbornCare' },
    { key: 'feeding_support', labelKey: 'tagDoulaFeedingSupport' },
    { key: 'sleep_shaping', labelKey: 'tagDoulaSleepShaping' },
    { key: 'overnight_support', labelKey: 'tagDoulaOvernightSupport' },
    { key: 'recovery_support', labelKey: 'tagDoulaRecoverySupport' },
    { key: 'calm_steady_presence', labelKey: 'tagDoulaCalmPresence' },
    { key: 'sibling_care', labelKey: 'tagDoulaSiblingCare' },
    { key: 'meal_prep_household', labelKey: 'tagDoulaMealPrep' },
    { key: 'multiples', labelKey: 'tagDoulaMultiples' },
    { key: 'csection_recovery', labelKey: 'tagDoulaCSection' },
] as const;

const DOULA_SERVICE_KEYS = ['birth_doula', 'postpartum_doula', 'night_nurse'];
const CHILDCARE_SERVICE_KEYS = ['babysitting', 'nanny'];

// The tag defs that follow from the kinds of care selected. No
// selection (or pet care alone) reads as childcare — the form's
// standing default. A doula-only selection shows only the doula
// set; a mixed selection shows both sets.
function tagDefsForServices(selected: string[]) {
    const hasDoula = selected.some(k => DOULA_SERVICE_KEYS.includes(k));
    const hasChildcare = selected.some(k => CHILDCARE_SERVICE_KEYS.includes(k)) || selected.includes('pet_care');
    const defs: readonly { key: string; labelKey: string }[] = [
        ...((!hasDoula || hasChildcare) ? TAG_DEFS : []),
        ...(hasDoula ? DOULA_TAG_DEFS : []),
    ];
    return defs.length > 0 ? defs : TAG_DEFS;
}

const AGE_DEFS = [
    { key: 'infant', labelKey: 'ageInfant' },
    { key: 'toddler', labelKey: 'ageToddler' },
    { key: 'preschool', labelKey: 'agePreschool' },
    { key: 'school_age', labelKey: 'ageSchool' },
] as const;

// 'live_in_nanny' added 2026-12-05 (taxonomy sweep): it is a
// childcare-family kind, so a mixed live-in + doula selection
// keeps the childcare tag set alongside the doula set.
CHILDCARE_SERVICE_KEYS.push('live_in_nanny');

// The kinds of care the referred caretaker provides (2026-12-05).
// Keys are the canonical caretaker_services values from migration
// 20261205030000 — the same vocabulary caregiver_profiles uses
// (service_type / service_interests), so the selection can carry
// into the profile on approval without translation.
const SERVICE_DEFS = [
    { key: 'babysitting', labelKey: 'svcBabysitting' },
    { key: 'nanny', labelKey: 'svcNanny' },
    { key: 'live_in_nanny', labelKey: 'svcLiveInNanny' },
    { key: 'birth_doula', labelKey: 'svcBirthDoula' },
    { key: 'postpartum_doula', labelKey: 'svcDoula' },
    { key: 'night_nurse', labelKey: 'svcNightNurse' },
    { key: 'pet_care', labelKey: 'svcPetCare' },
] as const;

const DURATIONS = [
    { key: 'lt_6_months', labelKey: 'durLt6' },
    { key: '6_12_months', labelKey: 'dur6_12' },
    { key: '1_2_years', labelKey: 'dur1_2' },
    { key: '2_5_years', labelKey: 'dur2_5' },
    { key: '5_plus_years', labelKey: 'dur5plus' },
] as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_CHARS_RE = /^[+()\-.\s\d]+$/;
const MAX_TAGS = 3;

function phoneDigits(v: string) {
    return v.replace(/\D/g, '');
}
function isPhoneLike(v: string) {
    const d = phoneDigits(v);
    return PHONE_CHARS_RE.test(v.trim()) && d.length >= 7 && d.length <= 15;
}

const inputCls = 'w-full px-4 py-3 rounded-xl border-2 border-[#546E5C] focus:border-[#1E6B4E] outline-none transition-colors text-[#2F3E34] bg-white';
const labelCls = 'block text-sm font-bold text-opeari-heading mb-1';

export default function ReferNanny() {
    const lang = useLang();
    const S = strings(lang).referral;
    const CP = strings(lang).carePage;

    const [token, setToken] = useState<string | null>(null);
    const [prefilled, setPrefilled] = useState(false);
    const [form, setForm] = useState({
        referrerFirst: '', referrerLast: '', referrerEmail: '', referrerPhone: '',
        nannyFirst: '', nannyLast: '', nannyEmail: '', nannyPhone: '',
        duration: '', note: '',
    });
    const [ages, setAges] = useState<string[]>([]);
    const [services, setServices] = useState<string[]>([]);
    const [tags, setTags] = useState<string[]>([]);
    const [shareConsent, setShareConsent] = useState(true);
    const [attribution, setAttribution] = useState<'first_name_initial' | 'initials' | 'anonymous' | 'private'>('first_name_initial');
    const [joinWaitlist, setJoinWaitlist] = useState(false);
    const [showDetail, setShowDetail] = useState(false);
    const [honeypot, setHoneypot] = useState('');
    const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'invalid' | 'error'>('idle');

    // A prefilled link resolves through the function — the token
    // never touches storage, and a dead link simply leaves the
    // form blank rather than erroring at a guest.
    useEffect(() => {
        const t = new URLSearchParams(window.location.search).get('t');
        if (!t) return;
        setToken(t);
        let active = true;
        (async () => {
            try {
                const res = await fetch(`/.netlify/functions/submit-referral?t=${encodeURIComponent(t)}`);
                if (!active || !res.ok) return;
                const data = await res.json().catch(() => null);
                const p = data?.prefill;
                if (!p) return;
                const parts = String(p.referrer_name || '').trim().split(/\s+/).filter(Boolean);
                setForm(f => ({
                    ...f,
                    referrerFirst: parts[0] || f.referrerFirst,
                    referrerLast: parts.slice(1).join(' ') || f.referrerLast,
                    referrerEmail: p.referrer_email || f.referrerEmail,
                    referrerPhone: p.referrer_phone || f.referrerPhone,
                }));
                setPrefilled(true);
            } catch { /* a blank form is the fallback, never an error wall */ }
        })();
        return () => { active = false; };
    }, []);

    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
        setForm(f => ({ ...f, [k]: e.target.value }));

    const toggleIn = (list: string[], setList: (v: string[]) => void, key: string) =>
        setList(list.includes(key) ? list.filter(x => x !== key) : [...list, key]);

    // Tags are optional detail now and cap at 3 — a fourth tap is
    // simply refused (the hint under the label says "Pick up to 3").
    const toggleTag = (key: string) => {
        if (tags.includes(key)) setTags(tags.filter(x => x !== key));
        else if (tags.length < MAX_TAGS) setTags([...tags, key]);
    };

    // Step 3: the tag set follows the kinds of care selected.
    // Changing the kinds prunes any already-picked tag that no
    // longer belongs to the visible set, so a tag is never
    // submitted invisibly after its kind is unselected.
    const visibleTagDefs = tagDefsForServices(services);
    const toggleService = (key: string) => {
        const next = services.includes(key) ? services.filter(x => x !== key) : [...services, key];
        setServices(next);
        const allowed = new Set(tagDefsForServices(next).map(d => d.key));
        setTags(prev => prev.filter(t => allowed.has(t)));
    };

    // Phone and email are separate prompts: either one is enough,
    // and each filled field must be valid on its own. A malformed
    // entry never silently counts as the other channel.
    const nannyEmailTrim = form.nannyEmail.trim();
    const nannyPhoneTrim = form.nannyPhone.trim();
    const nannyEmailValid = nannyEmailTrim === '' || EMAIL_RE.test(nannyEmailTrim);
    const nannyPhoneValid = nannyPhoneTrim === '' || isPhoneLike(nannyPhoneTrim);
    const contactValid =
        nannyEmailValid && nannyPhoneValid &&
        ((nannyEmailTrim !== '' && EMAIL_RE.test(nannyEmailTrim)) ||
            (nannyPhoneTrim !== '' && isPhoneLike(nannyPhoneTrim)));
    const nannyEmail = nannyEmailTrim.toLowerCase();
    const nannyPhone = nannyPhoneTrim;

    // The referrer's email is optional — its label in the About-you
    // band says so — with one exception: checking the waitlist
    // opt-in makes it required (it is the waitlist's key), and a
    // filled-in email must always be a real one. The function
    // enforces the same pairing.
    const referrerEmailTrim = form.referrerEmail.trim();
    const referrerEmailOk = referrerEmailTrim === ''
        ? !joinWaitlist
        : EMAIL_RE.test(referrerEmailTrim);

    const valid =
        form.nannyFirst.trim().length >= 1 && form.nannyLast.trim().length >= 1 &&
        contactValid &&
        form.referrerFirst.trim().length >= 1 && form.referrerLast.trim().length >= 1 &&
        referrerEmailOk;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (honeypot) { setStatus('success'); return; }
        if (!valid) { setStatus('invalid'); return; }
        setStatus('submitting');
        try {
            const res = await fetch('/.netlify/functions/submit-referral', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    token,
                    referrerName: `${form.referrerFirst.trim()} ${form.referrerLast.trim()}`,
                    referrerEmail: referrerEmailTrim,
                    referrerPhone: form.referrerPhone.trim(),
                    nannyName: `${form.nannyFirst.trim()} ${form.nannyLast.trim()}`,
                    nannyEmail,
                    nannyPhone,
                    duration: form.duration,
                    caretakerServices: services,
                    childrenAges: ages,
                    strengthTags: tags,
                    note: form.note.trim(),
                    shareConsent: shareConsent && attribution !== 'private',
                    nameDisplayConsent: attribution === 'first_name_initial',
                    attributionChoice: attribution,
                    joinWaitlist,
                    notifyLanguage: lang,
                    website: honeypot,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data?.ok) throw new Error('submit failed');
            setStatus('success');
        } catch {
            setStatus('error');
        }
    };

    const chip = (active: boolean) => ({
        background: active ? '#1E6B4E' : '#fff',
        color: active ? '#fff' : '#1E6B4E',
        border: '2px solid #8BD7C7',
        fontSize: 12, fontWeight: 700, padding: '7px 11px', borderRadius: 50,
        cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
    } as React.CSSProperties);

    if (status === 'success') {
        return (
            <div className="min-h-screen bg-opeari-bg flex items-center justify-center p-4">
                <div className="bg-white rounded-3xl shadow-card p-8 max-w-md w-full text-center animate-fade-in">
                    <div className="mb-5 flex justify-center">
                        <EmptyPear src="/opeari-proud.webp" width={88} />
                    </div>
                    <h1 className="text-3xl font-bold text-opeari-heading mb-4">
                        {form.nannyFirst.trim()
                            ? S.successTitleNamed.replace('{name}', form.nannyFirst.trim())
                            : S.successTitle}
                    </h1>
                    <p className="text-[#2F3E34] leading-relaxed">{nannyEmail ? S.successBody : S.successBodyContact}</p>
                    {joinWaitlist && (
                        <p className="text-[#2F3E34] leading-relaxed mt-3">{S.successWaitlistNote}</p>
                    )}
                    {!joinWaitlist && (
                        <div className="mt-5 pt-5 border-t border-[#E5EFE9]">
                            <h2 className="text-lg font-bold text-opeari-heading mb-2">{S.successFamilyInviteHeading}</h2>
                            <p className="text-[#2F3E34] leading-relaxed mb-4">{S.successFamilyInviteBody}</p>
                            <a href="/waitlist" className="inline-block bg-[#1E6B4E] text-white font-semibold rounded-full px-6 py-2.5">{S.successFamilyInviteCta}</a>
                        </div>
                    )}
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-opeari-bg py-3 px-4">
            <div className="max-w-2xl mx-auto bg-white rounded-3xl shadow-card p-5 sm:p-8 animate-fade-in">
                <div className="flex items-start gap-3">
                    <EmptyPear src="/opeari-happy.webp" width={52} />
                    <h1 className="text-3xl font-bold text-opeari-heading mb-1">{S.title}</h1>
                </div>
                <p className="font-semibold text-[#1E6B4E] mb-4">{S.quickSubline}</p>
                {prefilled && (
                    <p className="text-sm font-semibold text-[#1E6B4E] bg-[#F0FAF4] border border-[#8BD7C7] rounded-xl px-4 py-3 mb-4">{S.prefilledNote}</p>
                )}

                <form onSubmit={handleSubmit} noValidate>
                    {/* Honeypot — off-screen, tab-skipped; a filled
                        trap reads as a quiet success server-side. */}
                    <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, overflow: 'hidden' }}>
                        <label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" value={honeypot} onChange={e => setHoneypot(e.target.value)} /></label>
                    </div>

                    {/* ── The quick core ─────────────────────────── */}
                    <h2 className="text-lg font-bold text-opeari-heading mb-3">{S.nannyDetails}</h2>
                    <div className="grid grid-cols-2 gap-3 mb-3">
                        <div>
                            <label className={labelCls} htmlFor="ref-n-first">{S.nannyFirstName}</label>
                            <input id="ref-n-first" className={inputCls} value={form.nannyFirst} onChange={set('nannyFirst')} />
                        </div>
                        <div>
                            <label className={labelCls} htmlFor="ref-n-last">{S.nannyLastName}</label>
                            <input id="ref-n-last" className={inputCls} value={form.nannyLast} onChange={set('nannyLast')} />
                        </div>
                    </div>
                    <div className="mb-3">
                        <label className={labelCls} htmlFor="ref-n-phone">{S.nannyPhoneNumber}</label>
                        <input id="ref-n-phone" type="tel" className={inputCls} value={form.nannyPhone} onChange={set('nannyPhone')} autoComplete="off" placeholder={S.nannyPhonePlaceholder} />
                    </div>
                    <div className="mb-3">
                        <label className={labelCls} htmlFor="ref-n-email">{S.nannyEmail}</label>
                        <input id="ref-n-email" type="email" className={inputCls} value={form.nannyEmail} onChange={set('nannyEmail')} autoComplete="off" placeholder={S.nannyEmailPlaceholder} />
                    </div>

                    {/* What kind of care (2026-12-05): in the quick
                        core, not the collapsed detail — knowing WHAT
                        the caretaker provides is the point of the
                        referral now that Opeari covers more than
                        childcare. Optional and multi-select, like
                        the ages chips; an untouched question stores
                        nothing and reads as childcare, as before. */}
                    <fieldset className="mb-4">
                        <legend className={labelCls}>{S.servicesLabel}</legend>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            {SERVICE_DEFS.map(sv => (
                                <button key={sv.key} type="button" aria-pressed={services.includes(sv.key)} style={chip(services.includes(sv.key))} onClick={() => toggleService(sv.key)}>
                                    {S[sv.labelKey]}
                                </button>
                            ))}
                        </div>
                    </fieldset>

                    <div className="mb-4">
                        <label className={labelCls} htmlFor="ref-note">{S.noteLabel}</label>
                        <textarea id="ref-note" className={inputCls} rows={3} maxLength={600} value={form.note} onChange={set('note')} placeholder={S.notePlaceholder} />
                    </div>

                    <section aria-labelledby="ref-about-you" className="rounded-3xl px-4 py-3 sm:px-5 sm:py-4 mb-1" style={{ background: '#FFF0E9' }}>
                        <h2 id="ref-about-you" className="text-lg font-bold text-opeari-heading mb-3">{S.yourDetails}</h2>
                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <label className={labelCls} htmlFor="ref-rf-first">{S.firstName}</label>
                                <input id="ref-rf-first" className={inputCls} value={form.referrerFirst} onChange={set('referrerFirst')} autoComplete="given-name" />
                            </div>
                            <div>
                                <label className={labelCls} htmlFor="ref-rf-last">{S.lastName}</label>
                                <input id="ref-rf-last" className={inputCls} value={form.referrerLast} onChange={set('referrerLast')} autoComplete="family-name" />
                            </div>
                        </div>
                        <div className="mt-3">
                            <label className={labelCls} htmlFor="ref-rf-email">{S.yourEmailOptional}</label>
                            <input id="ref-rf-email" type="email" className={inputCls} value={form.referrerEmail} onChange={set('referrerEmail')} autoComplete="email" />
                        </div>
                    </section>

                    {/* ── Optional detail ────────────────────────── */}
                    <button
                        type="button"
                        aria-expanded={showDetail}
                        onClick={() => setShowDetail(v => !v)}
                        className="flex items-center gap-2 mt-3 mb-1 font-bold text-[#1E6B4E]"
                        style={{ fontFamily: 'Comfortaa, sans-serif', fontSize: 15 }}
                    >
                        <ChevronDown size={18} style={{ transform: showDetail ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
                        {S.moreDetail}
                    </button>
                    {showDetail && (
                        <div className="animate-fade-in">
                            <div className="mb-3">
                                <label className={labelCls} htmlFor="ref-duration">{S.howLong}</label>
                                <select id="ref-duration" className={inputCls} value={form.duration} onChange={set('duration')}>
                                    <option value="">—</option>
                                    {DURATIONS.map(d => (
                                        <option key={d.key} value={d.key}>{S[d.labelKey]}</option>
                                    ))}
                                </select>
                            </div>

                            <fieldset className="mb-3">
                                <legend className={labelCls}>{S.agesLabel}</legend>
                                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                    {AGE_DEFS.map(a => (
                                        <button key={a.key} type="button" aria-pressed={ages.includes(a.key)} style={chip(ages.includes(a.key))} onClick={() => toggleIn(ages, setAges, a.key)}>
                                            {S[a.labelKey]}
                                        </button>
                                    ))}
                                </div>
                            </fieldset>

                            <fieldset className="mb-3">
                                <legend className={labelCls}>{S.strengthsLabel}</legend>
                                <p className="text-xs text-[#2F3E34] mb-2">{S.tagsMax}</p>
                                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                    {visibleTagDefs.map(t => (
                                        <button key={t.key} type="button" aria-pressed={tags.includes(t.key)} style={chip(tags.includes(t.key))} onClick={() => toggleTag(t.key)}>
                                            {CP[t.labelKey as keyof typeof CP]}
                                        </button>
                                    ))}
                                </div>
                            </fieldset>

                            <div className="mb-3">
                                <label className={labelCls} htmlFor="ref-rf-phone">{S.phone}</label>
                                <input id="ref-rf-phone" type="tel" className={inputCls} value={form.referrerPhone} onChange={set('referrerPhone')} autoComplete="tel" />
                            </div>
                        </div>
                    )}

                    {/* ── Consents (settled stack, unchanged) ────── */}
                    <div className="flex flex-col gap-3 mt-4 mb-5">
                        <label htmlFor="ref-share" className="flex gap-3 items-start cursor-pointer text-left mb-0 font-normal">
                            <input id="ref-share" type="checkbox" checked={shareConsent} onChange={e => setShareConsent(e.target.checked)} className="mt-1 w-4 h-4 shrink-0 accent-[#1E6B4E] p-0" />
                            <span className="flex-1 text-sm text-[#2F3E34] leading-relaxed">{S.shareConsent}</span>
                        </label>
                        <div>
                            <p className="text-sm font-semibold text-[#2F3E34] mb-2">{S.attributionLabel}</p>
                            <div className="flex flex-col gap-2" role="radiogroup" aria-label={S.attributionLabel}>
                                {([
                                    ['first_name_initial', S.attributionFirstName],
                                    ['initials', S.attributionInitials],
                                    ['anonymous', S.attributionAnonymous],
                                    ['private', S.attributionPrivate],
                                ] as const).map(([value, label]) => (
                                    <label key={value} htmlFor={`ref-attr-${value}`} className="flex gap-3 items-start cursor-pointer text-left mb-0 font-normal">
                                        <input id={`ref-attr-${value}`} type="radio" name="ref-attribution" checked={attribution === value} onChange={() => setAttribution(value)} className="mt-1 w-4 h-4 shrink-0 accent-[#1E6B4E] p-0" />
                                        <span className="flex-1 text-sm text-[#2F3E34] leading-relaxed">{label}</span>
                                    </label>
                                ))}
                            </div>
                            {attribution === 'private' && (
                                <p className="text-sm text-[#2F3E34] leading-relaxed mt-2">{S.attributionPrivateNote}</p>
                            )}
                        </div>
                        <label htmlFor="ref-join" className="flex gap-3 items-start cursor-pointer text-left mb-0 font-normal">
                            <input id="ref-join" type="checkbox" checked={joinWaitlist} onChange={e => setJoinWaitlist(e.target.checked)} className="mt-1 w-4 h-4 shrink-0 accent-[#1E6B4E] p-0" />
                            <span className="flex-1 text-sm text-[#2F3E34] leading-relaxed">{S.joinWaitlist}</span>
                        </label>
                    </div>

                    {(status === 'invalid' || status === 'error') && (
                        <div role="alert" className="flex gap-2 items-start bg-[#FDECEA] text-[#B3261E] rounded-xl px-4 py-3 mb-4 text-sm font-semibold">
                            <AlertCircle size={18} className="shrink-0 mt-0.5" />
                            <span>{status === 'invalid' ? S.invalid : S.failed}</span>
                        </div>
                    )}

                    <button
                        type="submit"
                        disabled={status === 'submitting'}
                        className="w-full bg-[#1E6B4E] text-white font-bold py-4 rounded-xl hover:bg-[#16573E] transition-colors disabled:opacity-55"
                        style={{ fontFamily: 'Comfortaa, sans-serif' }}
                    >
                        {status === 'submitting' ? S.sending : S.submit}
                    </button>
                </form>

                {/* The long trust intro moved below the form in the
                    quick-door layout: the ask comes first, the
                    reassurance stays on the page. */}
                <p className="text-sm text-[#2F3E34] leading-relaxed mt-6">{S.intro}</p>

                {/* Pass-it-on QR (2026-12-06): the same page on
                    another phone. The asset encodes the canonical
                    referral URL only — never the viewer's link
                    token — so a scan always opens a fresh form and
                    a shared screenshot can never carry a credential. */}
                <div className="mt-6 rounded-3xl border-2 border-[#8BD7C7] bg-[#FFFAF5] px-5 py-5 text-center">
                    <h2 className="text-lg font-bold text-opeari-heading mb-1">{S.qrTitle}</h2>
                    <p className="text-sm text-[#2F3E34] leading-relaxed mb-4">{S.qrBody}</p>
                    <img src="/refer-qr.svg" alt={S.qrAlt} width={168} height={168} className="mx-auto" loading="lazy" />
                </div>
            </div>
        </div>
    );
}
