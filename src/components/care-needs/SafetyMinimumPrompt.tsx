import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { supabase } from '../../lib/supabase';
import { useLang } from '../../lib/i18n';
import { onboardingLang } from '../../lib/onboardingEsGate';
import {
    ONB, allergyState, isPhone, kidHasAge, kidHasName, normalizePhone, safetyGaps, safetyReady,
    type SafetyKid,
} from '../../lib/onboardingModel';
import { formatUsPhone } from '../../lib/waitlistInput';

// Session safety minimum at SEND time (2026-12-10), childcare only:
// at least one child (name + age), an explicit allergy answer per
// child being sent (kids.allergies_answered_at — unanswered never
// renders as "no allergies"), and a parent mobile phone. Inline, in
// the ThirdAdultPrompt pattern, saves to the profile — never a detour
// to Settings. Concierge kinds never mount this (pet care names no
// child; postpartum is about the parent).
// Children are own-row only (kids.user_id): a co-parent's household
// children are readable under kids_select_household but are not
// selectable in the editor and not updatable here (kids_update_own),
// so they are deliberately NOT half-wired in — that waits for the
// household stage-2 cutover, flagged in the PR.
// NOT here, flagged in the PR: emergency contact + allergy plan
// before CONFIRMATION — accept is the caregiver's tap, so blocking
// it there punishes the wrong person; it needs a family-side
// pre-confirmation surface of its own.

export interface AddedKid { id: string; name: string; birthday: string | null; display: string }

const input: CSSProperties = {
    width: '100%', boxSizing: 'border-box', background: '#fff',
    border: '2px solid rgba(139,215,199,0.55)', borderRadius: 12, padding: '11px 13px',
    color: '#2F3E34', fontFamily: 'Inter, sans-serif', fontSize: 14.5, outline: 'none',
};
const label: CSSProperties = {
    display: 'block', fontSize: 13, fontWeight: 700, color: '#1E6B4E',
    margin: '14px 0 6px', fontFamily: 'Comfortaa, sans-serif',
};

type Answer = { choice: '' | 'none' | 'list'; text: string; month: string; year: string; name: string };
const emptyAnswer = (): Answer => ({ choice: '', text: '', month: '', year: '', name: '' });

export default function SafetyMinimumPrompt({ selectedKidIds, onReady, onKidAdded }: {
    selectedKidIds: string[];
    onReady: (ready: boolean) => void;
    onKidAdded?: (kid: AddedKid) => void;
}) {
    const lang = onboardingLang(useLang());
    const t = ONB[lang];
    const [kids, setKids] = useState<SafetyKid[] | null>(null);
    const [phone, setPhone] = useState('');
    const [savedPhone, setSavedPhone] = useState('');
    const [answers, setAnswers] = useState<Record<string, Answer>>({});
    const [newName, setNewName] = useState('');
    const [newAnswer, setNewAnswer] = useState<Answer>(emptyAnswer());
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const [loadFailed, setLoadFailed] = useState(false);
    const [reloads, setReloads] = useState(0);
    const userId = useRef<string | null>(null);
    const readyRef = useRef<boolean | null>(null);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user || cancelled) return;
            userId.current = user.id;
            const [m, k] = await Promise.all([
                supabase.from('members').select('phone').eq('id', user.id).maybeSingle(),
                supabase.from('kids')
                    .select('id, first_name, name, birthday, birth_year, birth_month, allergies, allergy_notes, allergies_answered_at')
                    .eq('user_id', user.id).order('created_at'),
            ]);
            if (cancelled) return;
            // A failed read is NOT "no children": treating it as an
            // empty list invited a duplicate child on Save. Show a
            // retry and keep the send blocked instead.
            if (k.error || m.error) { setLoadFailed(true); return; }
            setLoadFailed(false);
            setPhone(m.data?.phone || ''); setSavedPhone(m.data?.phone || '');
            setKids((k.data as SafetyKid[]) || []);
        })();
        return () => { cancelled = true; };
    }, [reloads]);

    // Unmount (kind switched to concierge, form closed) must not leave
    // a stale "ready" behind in the parent.
    useEffect(() => () => onReady(false), []); // eslint-disable-line react-hooks/exhaustive-deps

    const relevant = useMemo(() => {
        if (!kids) return [];
        const picked = kids.filter(k => selectedKidIds.includes(k.id));
        return picked.length ? picked : kids;
    }, [kids, selectedKidIds]);
    const gaps = kids ? safetyGaps(relevant, savedPhone) : null;
    const ready = !!gaps && safetyReady(gaps) && !loadFailed;

    useEffect(() => {
        if (kids && readyRef.current !== ready) { readyRef.current = ready; onReady(ready); }
    }, [kids, ready, onReady]);

    if (loadFailed) return (
        <section aria-label={t.safetyTitle} style={{
            background: '#FFFAF5', border: '2px solid #F8C3B3', borderRadius: 18,
            padding: '16px 18px 18px', marginTop: 18,
        }}>
            <h3 style={{ fontFamily: 'Comfortaa, sans-serif', color: '#1E6B4E', fontSize: 17, margin: 0 }}>{t.safetyTitle}</h3>
            <p role="alert" style={{ fontFamily: 'Inter, sans-serif', fontSize: 13.5, color: '#9C4A1F', lineHeight: 1.55 }}>{t.safetyLoadFailed}</p>
            <button type="button" onClick={() => setReloads(n => n + 1)} style={{
                padding: '12px 22px', borderRadius: 999, border: 'none', background: '#1E6B4E',
                color: '#FFFAF5', fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 14.5, cursor: 'pointer',
            }}>{t.retry}</button>
        </section>
    );
    if (!kids || !gaps) return null;
    if (ready) return null; // silent once the basics are on file

    const answerFor = (id: string) => answers[id] || emptyAnswer();
    const setAnswer = (id: string, patch: Partial<Answer>) =>
        setAnswers(prev => ({ ...prev, [id]: { ...emptyAnswer(), ...prev[id], ...patch } }));

    const allergyFields = (a: Answer, set: (p: Partial<Answer>) => void, name: string) => (
        <>
            <label style={label}>{t.allergyQ(name)}</label>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {([['none', t.allergyNone], ['list', t.allergyList]] as const).map(([v, text]) => (
                    <button key={v} type="button" aria-pressed={a.choice === v} onClick={() => set({ choice: v })}
                        style={{ padding: '9px 15px', borderRadius: 999, cursor: 'pointer',
                            border: a.choice === v ? '2px solid #1E6B4E' : '1.5px solid #8BD7C7',
                            background: a.choice === v ? '#1E6B4E' : '#FFFAF5',
                            color: a.choice === v ? '#FFFAF5' : '#2F3E34',
                            fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 13.5 }}>{text}</button>
                ))}
            </div>
            {a.choice === 'list' && (
                <input style={{ ...input, marginTop: 10 }} value={a.text} placeholder={t.allergyText}
                    onChange={e => set({ text: e.target.value })} />
            )}
        </>
    );
    const ageFields = (a: Answer, set: (p: Partial<Answer>) => void) => (
        <div style={{ display: 'flex', gap: 10 }}>
            <div style={{ flex: 1 }}>
                <label style={label}>{t.birthMonth}</label>
                <select style={input} value={a.month} onChange={e => set({ month: e.target.value })}>
                    <option value="">—</option>
                    {Array.from({ length: 12 }, (_, m) => <option key={m + 1} value={m + 1}>{m + 1}</option>)}
                </select>
            </div>
            <div style={{ flex: 1 }}>
                <label style={label}>{t.birthYear}</label>
                <select style={input} value={a.year} onChange={e => set({ year: e.target.value })}>
                    <option value="">—</option>
                    {Array.from({ length: 19 }, (_, y) => { const v = new Date().getFullYear() - y; return <option key={v} value={v}>{v}</option>; })}
                </select>
            </div>
        </div>
    );

    const allergyPayload = (a: Answer) => {
        if (a.choice === 'none') return { allergies: [], allergies_answered_at: new Date().toISOString() };
        if (a.choice === 'list') {
            const list = a.text.split(',').map(x => x.trim()).filter(Boolean);
            if (list.length) return { allergies: list, allergies_answered_at: new Date().toISOString() };
        }
        return null;
    };

    const save = async () => {
        if (!userId.current || busy) return;
        setBusy(true); setFailed(false);
        try {
            if (!isPhone(phone)) throw new Error('phone');
            const { data: phoneRows, error: phoneErr } = await supabase.from('members')
                .update({ phone: normalizePhone(phone) }).eq('id', userId.current).select('id');
            if (phoneErr || !phoneRows?.length) throw phoneErr || new Error('phone row');
            setSavedPhone(normalizePhone(phone));

            let nextKids = kids;
            if (gaps.noChild) {
                const allergy = allergyPayload(newAnswer);
                if (!newName.trim() || !newAnswer.month || !newAnswer.year || !allergy) throw new Error('child');
                const { data, error } = await supabase.from('kids').insert({
                    user_id: userId.current, first_name: newName.trim(), name: newName.trim(),
                    birth_month: parseInt(newAnswer.month, 10), birth_year: parseInt(newAnswer.year, 10),
                    ...allergy,
                }).select('id, first_name, name, birthday, birth_year, birth_month, allergies, allergy_notes, allergies_answered_at').single();
                if (error || !data) throw error || new Error('child');
                nextKids = [...kids, data as SafetyKid];
                const age = new Date().getFullYear() - parseInt(newAnswer.year, 10);
                onKidAdded?.({ id: data.id, name: newName.trim(), birthday: null, display: `${newName.trim()}, ${age}` });
            }
            for (const id of gaps.kidIds) {
                const kid = relevant.find(k => k.id === id);
                if (!kid) continue;
                const a = answerFor(id);
                const patch: Record<string, any> = {};
                if (!kidHasName(kid)) {
                    if (!a.name.trim()) throw new Error('name');
                    patch.first_name = a.name.trim(); patch.name = a.name.trim();
                }
                if (!kidHasAge(kid)) {
                    if (!a.month || !a.year) throw new Error('age');
                    patch.birth_month = parseInt(a.month, 10); patch.birth_year = parseInt(a.year, 10);
                }
                if (allergyState(kid) === 'unanswered') {
                    const allergy = allergyPayload(a);
                    if (!allergy) throw new Error('allergy');
                    Object.assign(patch, allergy);
                }
                if (Object.keys(patch).length) {
                    const { data: rows, error } = await supabase.from('kids').update(patch).eq('id', id).select('id');
                    if (error || !rows?.length) throw error || new Error('kid row');
                    nextKids = nextKids.map(k => k.id === id ? { ...k, ...patch } : k);
                }
            }
            setKids(nextKids);
        } catch {
            setFailed(true);
        } finally { setBusy(false); }
    };

    return (
        <section aria-label={t.safetyTitle} style={{
            background: '#FFFAF5', border: '2px solid #F8C3B3', borderRadius: 18,
            padding: '16px 18px 18px', marginTop: 18,
        }}>
            <h3 style={{ fontFamily: 'Comfortaa, sans-serif', color: '#1E6B4E', fontSize: 17, margin: 0 }}>{t.safetyTitle}</h3>
            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 13.5, color: '#546E5C', lineHeight: 1.55, margin: '6px 0 0' }}>{t.safetyBody}</p>
            {gaps.phone && (
                <>
                    <label style={label}>{t.safetyPhone}</label>
                    <input style={input} value={formatUsPhone(phone)} inputMode="tel" autoComplete="tel" placeholder="(555) 014-2200" onChange={e => setPhone(formatUsPhone(e.target.value))} />
                    {!!phone.trim() && !isPhone(phone) && <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 12.5, color: '#9C4A1F', margin: '4px 0 0' }}>{t.phoneError}</p>}
                </>
            )}
            {gaps.noChild && (
                <>
                    <label style={label}>{t.safetyChild}</label>
                    <input style={input} value={newName} placeholder={t.childName} onChange={e => setNewName(e.target.value)} />
                    {ageFields(newAnswer, p => setNewAnswer(prev => ({ ...prev, ...p })))}
                    {allergyFields(newAnswer, p => setNewAnswer(prev => ({ ...prev, ...p })), newName.trim() || t.yourChild)}
                </>
            )}
            {relevant.filter(k => gaps.kidIds.includes(k.id)).map(kid => {
                const name = (kid.first_name || kid.name || '').trim() || answerFor(kid.id).name.trim() || t.yourChild;
                return (
                    <div key={kid.id}>
                        {!kidHasName(kid) && (<>
                            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 13.5, color: '#2F3E34', margin: '14px 0 0' }}>{t.safetyMissingName}</p>
                            <label style={label}>{t.childName}</label>
                            <input style={input} value={answerFor(kid.id).name} placeholder={t.childName}
                                onChange={e => setAnswer(kid.id, { name: e.target.value })} />
                        </>)}
                        {!kidHasAge(kid) && (<>
                            <p style={{ fontFamily: 'Inter, sans-serif', fontSize: 13.5, color: '#2F3E34', margin: '14px 0 0' }}>{t.safetyMissingAge(name)}</p>
                            {ageFields(answerFor(kid.id), p => setAnswer(kid.id, p))}
                        </>)}
                        {allergyState(kid) === 'unanswered' && allergyFields(answerFor(kid.id), p => setAnswer(kid.id, p), name)}
                    </div>
                );
            })}
            {failed && <p role="alert" style={{ fontFamily: 'Inter, sans-serif', fontSize: 13.5, color: '#9C4A1F' }}>{t.safetyFailed}</p>}
            <button type="button" onClick={save} disabled={busy} style={{
                marginTop: 16, padding: '12px 22px', borderRadius: 999, border: 'none',
                background: '#1E6B4E', color: '#FFFAF5', fontFamily: 'Comfortaa, sans-serif',
                fontWeight: 700, fontSize: 14.5, cursor: 'pointer',
            }}>{busy ? t.saving : t.safetySave}</button>
        </section>
    );
}

/** Blocked-send surface for an EXISTING need (2026-12-10 verifier
 * round 2): the choke point in lib/careRequests refused the send or
 * the audience widen, and this says so where the family tapped. The
 * owner finishes the same inline prompt right here — no detour to
 * Settings; a shared editor cannot complete the owner's record
 * under RLS, so they get that truth instead of a form that would
 * fail. A failed check fails closed and says nothing went out. */
export function SafetySendGate({ block, isOwner }: {
    block: 'missing' | 'unavailable' | null;
    isOwner: boolean;
}) {
    const lang = onboardingLang(useLang());
    const t = ONB[lang];
    const [ready, setReady] = useState(false);
    if (!block) return null;
    if (block === 'missing' && isOwner) return (
        <div style={{ marginTop: 12 }}>
            {!ready && (
                <p role="alert" style={{ fontFamily: 'Inter, sans-serif', fontSize: 13.5, color: '#9C4A1F', lineHeight: 1.55, margin: 0 }}>
                    {t.safetySendBlocked}
                </p>
            )}
            <SafetyMinimumPrompt selectedKidIds={[]} onReady={setReady} />
            {ready && (
                <p role="status" style={{ fontFamily: 'Inter, sans-serif', fontSize: 13.5, fontWeight: 700, color: '#1E6B4E', lineHeight: 1.55, margin: 0 }}>
                    {t.safetySendReady}
                </p>
            )}
        </div>
    );
    return (
        <p role="alert" style={{
            fontFamily: 'Inter, sans-serif', fontSize: 13.5, color: '#9C4A1F', lineHeight: 1.55,
            background: '#FFFAF5', border: '2px solid #F8C3B3', borderRadius: 18, padding: '14px 16px', margin: '12px 0 0',
        }}>
            {block === 'unavailable' ? t.safetySendUnavailable : t.safetySendOwnerOnly}
        </p>
    );
}
