import { useEffect, useState } from 'react';
import { CheckCircle, AlertCircle } from 'lucide-react';
import { strings, useLang } from '../lib/i18n';

// ── Refer a Nanny (Batch 4) ──────────────────────────────────────
// The public half of the referral link flow. A parent who agreed
// to refer her nanny opens the link she was sent (her details
// prefilled by the token, resolved server-side) and completes a
// STRUCTURED referral: how long, which ages, the reflection tag
// set for strengths, a short note, and two consent choices.
// (2026-12-03: the contact fields carry "why we ask" lines; the
// referrer's own email is optional unless she checks the waitlist
// opt-in for herself at the end of the form — the one case where
// a submission also creates a waitlist row, and it is hers.)
//
// The guards live server-side (submit-referral + migration
// 20261201002100) and this page honors them in what it promises:
// the referral is invisible until the nanny joins and is approved;
// her email carries the tags, never the note; joining is her
// choice — a referral never creates an account. No login: the
// link token (when present) is the only credential, and the form
// works without one too.

const TAG_DEFS = [
    { key: 'on_time', labelKey: 'tagOnTime' },
    { key: 'great_updates', labelKey: 'tagGreatUpdates' },
    { key: 'followed_plan', labelKey: 'tagFollowedPlan' },
    { key: 'warm_with_kids', labelKey: 'tagWarmWithKids' },
    { key: 'calm_under_pressure', labelKey: 'tagCalmUnderPressure' },
    { key: 'left_tidy', labelKey: 'tagLeftTidy' },
] as const;

const AGE_DEFS = [
    { key: 'infant', labelKey: 'ageInfant' },
    { key: 'toddler', labelKey: 'ageToddler' },
    { key: 'preschool', labelKey: 'agePreschool' },
    { key: 'school_age', labelKey: 'ageSchool' },
] as const;

const DURATIONS = [
    { key: 'lt_6_months', labelKey: 'durLt6' },
    { key: '6_12_months', labelKey: 'dur6_12' },
    { key: '1_2_years', labelKey: 'dur1_2' },
    { key: '2_5_years', labelKey: 'dur2_5' },
    { key: '5_plus_years', labelKey: 'dur5plus' },
] as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const inputCls = 'w-full px-4 py-3 rounded-xl border-2 border-[#E8F5F0] focus:border-[#1E6B4E] outline-none transition-colors text-[#2F3E34] bg-white';
const labelCls = 'block text-sm font-bold text-opeari-heading mb-1.5';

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
    const [tags, setTags] = useState<string[]>([]);
    const [shareConsent, setShareConsent] = useState(true);
    const [nameConsent, setNameConsent] = useState(false);
    const [joinWaitlist, setJoinWaitlist] = useState(false);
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

    // Her email is optional — the "why we ask" line says so — with
    // one exception: checking the waitlist opt-in makes it required
    // (it is the waitlist's key), and a filled-in email must always
    // be a real one. The function enforces the same pairing.
    const referrerEmailTrim = form.referrerEmail.trim();
    const referrerEmailOk = referrerEmailTrim === ''
        ? !joinWaitlist
        : EMAIL_RE.test(referrerEmailTrim);

    const valid =
        form.referrerFirst.trim().length >= 1 && form.referrerLast.trim().length >= 1 &&
        referrerEmailOk &&
        form.nannyFirst.trim().length >= 1 && form.nannyLast.trim().length >= 1 &&
        EMAIL_RE.test(form.nannyEmail.trim()) &&
        form.duration !== '' && ages.length >= 1 && tags.length >= 1 &&
        form.note.trim().length >= 10 && form.note.trim().length <= 600;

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
                    referrerEmail: form.referrerEmail.trim(),
                    referrerPhone: form.referrerPhone.trim(),
                    nannyName: `${form.nannyFirst.trim()} ${form.nannyLast.trim()}`,
                    nannyEmail: form.nannyEmail.trim(),
                    nannyPhone: form.nannyPhone.trim(),
                    duration: form.duration,
                    childrenAges: ages,
                    strengthTags: tags,
                    note: form.note.trim(),
                    shareConsent,
                    nameDisplayConsent: nameConsent,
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
        fontSize: 12.5, fontWeight: 700, padding: '9px 14px', borderRadius: 50,
        cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
    } as React.CSSProperties);

    if (status === 'success') {
        return (
            <div className="min-h-screen bg-opeari-bg flex items-center justify-center p-4">
                <div className="bg-white rounded-3xl shadow-card p-8 max-w-md w-full text-center animate-fade-in">
                    <div className="text-[#1E6B4E] mb-6 flex justify-center">
                        <CheckCircle size={64} />
                    </div>
                    <h1 className="text-3xl font-bold text-opeari-heading mb-4">
                        {form.nannyFirst.trim()
                            ? S.successTitleNamed.replace('{name}', form.nannyFirst.trim())
                            : S.successTitle}
                    </h1>
                    <p className="text-[#546E5C] leading-relaxed">{S.successBody}</p>
                    {joinWaitlist && (
                        <p className="text-[#546E5C] leading-relaxed mt-3">{S.successWaitlistNote}</p>
                    )}
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-opeari-bg py-10 px-4">
            <div className="max-w-2xl mx-auto bg-white rounded-3xl shadow-card p-6 sm:p-10 animate-fade-in">
                <h1 className="text-3xl font-bold text-opeari-heading mb-3">{S.title}</h1>
                <p className="text-[#546E5C] leading-relaxed mb-8">{S.intro}</p>
                {prefilled && (
                    <p className="text-sm font-semibold text-[#1E6B4E] bg-[#F0FAF4] border border-[#8BD7C7] rounded-xl px-4 py-3 mb-6">{S.prefilledNote}</p>
                )}

                <form onSubmit={handleSubmit} noValidate>
                    {/* Honeypot — off-screen, tab-skipped; a filled
                        trap reads as a quiet success server-side. */}
                    <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, overflow: 'hidden' }}>
                        <label>Website<input type="text" name="website" tabIndex={-1} autoComplete="off" value={honeypot} onChange={e => setHoneypot(e.target.value)} /></label>
                    </div>

                    <h2 className="text-lg font-bold text-opeari-heading mt-2 mb-4">{S.yourDetails}</h2>
                    <div className="grid sm:grid-cols-2 gap-4 mb-4">
                        <div>
                            <label className={labelCls} htmlFor="ref-rf-first">{S.firstName}</label>
                            <input id="ref-rf-first" className={inputCls} value={form.referrerFirst} onChange={set('referrerFirst')} autoComplete="given-name" />
                        </div>
                        <div>
                            <label className={labelCls} htmlFor="ref-rf-last">{S.lastName}</label>
                            <input id="ref-rf-last" className={inputCls} value={form.referrerLast} onChange={set('referrerLast')} autoComplete="family-name" />
                        </div>
                        <div>
                            <label className={labelCls} htmlFor="ref-rf-email">{S.email}</label>
                            <input id="ref-rf-email" type="email" className={inputCls} value={form.referrerEmail} onChange={set('referrerEmail')} autoComplete="email" aria-describedby="ref-rf-email-why" />
                            <p id="ref-rf-email-why" className="text-xs text-[#546E5C] mt-1.5">{S.emailWhy}</p>
                        </div>
                        <div>
                            <label className={labelCls} htmlFor="ref-rf-phone">{S.phone}</label>
                            <input id="ref-rf-phone" type="tel" className={inputCls} value={form.referrerPhone} onChange={set('referrerPhone')} autoComplete="tel" />
                        </div>
                    </div>

                    <h2 className="text-lg font-bold text-opeari-heading mt-8 mb-4">{S.nannyDetails}</h2>
                    <div className="grid sm:grid-cols-2 gap-4 mb-4">
                        <div>
                            <label className={labelCls} htmlFor="ref-n-first">{S.nannyFirstName}</label>
                            <input id="ref-n-first" className={inputCls} value={form.nannyFirst} onChange={set('nannyFirst')} />
                        </div>
                        <div>
                            <label className={labelCls} htmlFor="ref-n-last">{S.nannyLastName}</label>
                            <input id="ref-n-last" className={inputCls} value={form.nannyLast} onChange={set('nannyLast')} />
                        </div>
                        <div>
                            <label className={labelCls} htmlFor="ref-n-email">{S.nannyEmail}</label>
                            <input id="ref-n-email" type="email" className={inputCls} value={form.nannyEmail} onChange={set('nannyEmail')} aria-describedby="ref-n-email-why" />
                            <p id="ref-n-email-why" className="text-xs text-[#546E5C] mt-1.5">
                                {form.nannyFirst.trim()
                                    ? S.nannyEmailWhy.replace('{name}', form.nannyFirst.trim())
                                    : S.nannyEmailWhyGeneric}
                            </p>
                        </div>
                        <div>
                            <label className={labelCls} htmlFor="ref-n-phone">{S.nannyPhone}</label>
                            <input id="ref-n-phone" type="tel" className={inputCls} value={form.nannyPhone} onChange={set('nannyPhone')} />
                        </div>
                    </div>

                    <div className="mb-4">
                        <label className={labelCls} htmlFor="ref-duration">{S.howLong}</label>
                        <select id="ref-duration" className={inputCls} value={form.duration} onChange={set('duration')}>
                            <option value="">—</option>
                            {DURATIONS.map(d => (
                                <option key={d.key} value={d.key}>{S[d.labelKey]}</option>
                            ))}
                        </select>
                    </div>

                    <fieldset className="mb-4">
                        <legend className={labelCls}>{S.agesLabel}</legend>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            {AGE_DEFS.map(a => (
                                <button key={a.key} type="button" aria-pressed={ages.includes(a.key)} style={chip(ages.includes(a.key))} onClick={() => toggleIn(ages, setAges, a.key)}>
                                    {S[a.labelKey]}
                                </button>
                            ))}
                        </div>
                    </fieldset>

                    <fieldset className="mb-4">
                        <legend className={labelCls}>{S.strengthsLabel}</legend>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                            {TAG_DEFS.map(t => (
                                <button key={t.key} type="button" aria-pressed={tags.includes(t.key)} style={chip(tags.includes(t.key))} onClick={() => toggleIn(tags, setTags, t.key)}>
                                    {CP[t.labelKey]}
                                </button>
                            ))}
                        </div>
                    </fieldset>

                    <div className="mb-4">
                        <label className={labelCls} htmlFor="ref-note">{S.noteLabel}</label>
                        <textarea id="ref-note" className={inputCls} rows={4} maxLength={600} value={form.note} onChange={set('note')} placeholder={S.notePlaceholder} aria-describedby="ref-note-hint" />
                        <p id="ref-note-hint" className="text-xs text-[#546E5C] mt-1.5">{S.noteHint}</p>
                    </div>

                    <div className="flex flex-col gap-3 mb-6">
                        <label htmlFor="ref-share" className="flex gap-3 items-start cursor-pointer text-left" style={{ display: 'flex', marginBottom: 0, fontWeight: 400 }}>
                            <input id="ref-share" type="checkbox" checked={shareConsent} onChange={e => setShareConsent(e.target.checked)} className="mt-1 w-4 h-4 shrink-0 accent-[#1E6B4E]" style={{ width: 16, height: 16, padding: 0 }} />
                            <span className="flex-1 text-sm text-[#2F3E34] leading-relaxed">{S.shareConsent}</span>
                        </label>
                        <label htmlFor="ref-name" className="flex gap-3 items-start cursor-pointer text-left" style={{ display: 'flex', marginBottom: 0, fontWeight: 400 }}>
                            <input id="ref-name" type="checkbox" checked={nameConsent} onChange={e => setNameConsent(e.target.checked)} className="mt-1 w-4 h-4 shrink-0 accent-[#1E6B4E]" style={{ width: 16, height: 16, padding: 0 }} />
                            <span className="flex-1 text-sm text-[#2F3E34] leading-relaxed">{S.nameConsent}</span>
                        </label>
                        <label htmlFor="ref-join" className="flex gap-3 items-start cursor-pointer text-left" style={{ display: 'flex', marginBottom: 0, fontWeight: 400 }}>
                            <input id="ref-join" type="checkbox" checked={joinWaitlist} onChange={e => setJoinWaitlist(e.target.checked)} className="mt-1 w-4 h-4 shrink-0 accent-[#1E6B4E]" style={{ width: 16, height: 16, padding: 0 }} />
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
            </div>
        </div>
    );
}
