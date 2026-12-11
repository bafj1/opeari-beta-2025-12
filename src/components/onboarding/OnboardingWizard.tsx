import type { CSSProperties, ReactNode } from 'react';
import { useOnboarding } from './useOnboarding';
import OnboardingLayout from './OnboardingLayout';
import { useLang } from '../../lib/i18n';
import { SOUTH_BAY_CITIES } from '../../lib/caregiverPreferences';
import {
    AGE_GROUPS_ONB, BLOCKS, DAYS, LANGUAGES_ONB, ONB, SERVICE_KINDS,
    SERVICE_LABELS, YEARS_ONB, neighborhoodsForZip,
} from '../../lib/onboardingModel';

// Minimal onboarding (2026-12-10): confirm, interests, then kids
// (family, skippable) or experience + real days (caregiver).
// "Set up later" on every screen; the dashboard walkthrough card is
// the next-login reminder. Spanish throughout via members.
// preferred_language; safety strings pending human review.

const input: CSSProperties = {
    width: '100%', boxSizing: 'border-box', background: '#fff',
    border: '2px solid rgba(139,215,199,0.55)', borderRadius: 12,
    padding: '12px 14px', color: '#2F3E34', fontFamily: 'Inter, sans-serif',
    fontSize: 15, outline: 'none',
};
const label: CSSProperties = {
    display: 'block', fontSize: 13, fontWeight: 700, color: '#1E6B4E',
    margin: '16px 0 6px', fontFamily: 'Comfortaa, sans-serif',
};
const hint: CSSProperties = { fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', margin: '4px 0 0', lineHeight: 1.5 };

function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
    return (
        <button type="button" aria-pressed={on} onClick={onClick} style={{
            padding: '9px 15px', borderRadius: 999, cursor: 'pointer',
            border: on ? '2px solid #1E6B4E' : '1.5px solid #8BD7C7',
            background: on ? '#1E6B4E' : '#FFFAF5', color: on ? '#FFFAF5' : '#2F3E34',
            fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 13.5,
        }}>{children}</button>
    );
}
const Chips = ({ children }: { children: ReactNode }) =>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{children}</div>;
const Title = ({ children }: { children: ReactNode }) => (
    <h1 id="onboarding-step-title" tabIndex={-1} style={{
        fontFamily: 'Comfortaa, sans-serif', color: '#1E6B4E', fontSize: 26,
        margin: '0 0 6px', lineHeight: 1.25, outline: 'none',
    }}>{children}</h1>
);
const toggle = (list: string[], v: string) => list.includes(v) ? list.filter(x => x !== v) : [...list, v];

export default function OnboardingWizard() {
    const o = useOnboarding();
    const { data, updateData: set, step, total } = o;
    const lang = useLang();
    const t = ONB[lang];
    const caregiver = data.intent === 'caregiver';
    const last = step === total - 1;

    if (o.loading) return (
        <OnboardingLayout step={0} total={total} intent={data.intent}>
            <p style={{ ...hint, textAlign: 'center', padding: 40 }}>{t.loading}</p>
        </OnboardingLayout>
    );

    const confirm = (
        <>
            <Title>{t.confirmTitle}</Title>
            <p style={hint}>{t.confirmBody}</p>
            {o.roleBlocked ? (
                <div style={{ background: '#FFFAF5', border: '1.5px solid #F8C3B3', borderRadius: 14, padding: '12px 14px', marginTop: 14 }}>
                    <p style={{ ...hint, margin: 0 }}>{t.roleBlocked}</p>
                </div>
            ) : o.roleUnknown ? (
                <Chips>
                    <Chip on={data.intent === 'family'} onClick={() => set('intent', 'family')}>{t.familyRole}</Chip>
                    <Chip on={data.intent === 'caregiver'} onClick={() => set('intent', 'caregiver')}>{t.caregiverRole}</Chip>
                </Chips>
            ) : (
                <div style={{ background: '#FFFAF5', border: '1.5px solid #8BD7C7', borderRadius: 14, padding: '12px 14px', marginTop: 14 }}>
                    <strong style={{ fontFamily: 'Comfortaa, sans-serif', color: '#1E6B4E', fontSize: 14.5 }}>
                        {caregiver ? t.caregiverRole : t.familyRole}
                    </strong>
                    <p style={hint}>{t.roleNote}</p>
                </div>
            )}
            <label style={label}>{t.firstName}</label>
            <input style={input} value={data.firstName} autoComplete="given-name" onChange={e => set('firstName', e.target.value)} />
            <label style={label}>{t.lastName}</label>
            <input style={input} value={data.lastName} autoComplete="family-name" onChange={e => set('lastName', e.target.value)} />
            <label style={label}>{t.zip}</label>
            <input style={input} value={data.zipCode} inputMode="numeric" maxLength={5} autoComplete="postal-code"
                onChange={e => set('zipCode', e.target.value.replace(/\D/g, ''))} />
            <label style={label}>{t.phone}</label>
            <input style={input} value={data.phone} inputMode="tel" autoComplete="tel" onChange={e => set('phone', e.target.value)} />
            <p style={hint}>{t.phoneHint}</p>
            {caregiver ? (
                <>
                    <label style={label}>{t.areas}</label>
                    <p style={{ ...hint, marginBottom: 8 }}>{t.areasHint}</p>
                    <Chips>{SOUTH_BAY_CITIES.map(c => (
                        <Chip key={c} on={data.areas.includes(c)} onClick={() => set('areas', toggle(data.areas, c))}>{c}</Chip>
                    ))}</Chips>
                </>
            ) : (
                <>
                    <label style={label}>{t.neighborhood}</label>
                    <p style={{ ...hint, marginBottom: 8 }}>{t.neighborhoodHint}</p>
                    <Chips>{neighborhoodsForZip(data.zipCode).map(n => (
                        <Chip key={n} on={data.neighborhood === n} onClick={() => set('neighborhood', data.neighborhood === n ? '' : n)}>{n}</Chip>
                    ))}</Chips>
                    <input style={{ ...input, marginTop: 10 }} value={neighborhoodsForZip(data.zipCode).includes(data.neighborhood) ? '' : data.neighborhood}
                        placeholder={t.otherArea} onChange={e => set('neighborhood', e.target.value)} />
                </>
            )}
            {!o.basicsOk && <p style={{ ...hint, color: '#9C4A1F', marginTop: 12 }}>{t.needBasics}</p>}
        </>
    );

    const interests = (
        <>
            <Title>{caregiver ? t.interestsCaregiver : t.interestsFamily}</Title>
            <p style={{ ...hint, marginBottom: 14 }}>{t.interestsHint}</p>
            <Chips>{SERVICE_KINDS.map(k => (
                <Chip key={k} on={data.services.includes(k)} onClick={() => set('services', toggle(data.services, k))}>
                    {SERVICE_LABELS[lang][k]}
                </Chip>
            ))}</Chips>
            {!caregiver && (
                <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', marginTop: 22, cursor: 'pointer',
                    background: '#FFFAF5', border: '1.5px solid #F8C3B3', borderRadius: 14, padding: '12px 14px' }}>
                    <input type="checkbox" checked={data.nannyShareInterest}
                        onChange={e => set('nannyShareInterest', e.target.checked)} style={{ marginTop: 3, accentColor: '#1E6B4E' }} />
                    <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 14, color: '#2F3E34', lineHeight: 1.5 }}>{t.nannyShare}</span>
                </label>
            )}
        </>
    );

    const kids = (
        <>
            <Title>{t.kidsTitle}</Title>
            <p style={{ ...hint, marginBottom: 10 }}>{t.kidsHint}</p>
            {data.kids.map((k, i) => (
                <div key={k.id} style={{ border: '1.5px solid #8BD7C7', borderRadius: 14, padding: '4px 14px 14px', marginBottom: 12 }}>
                    <label style={label}>{t.childName}</label>
                    <input style={input} value={k.firstName} onChange={e => set('kids', data.kids.map((x, j) => j === i ? { ...x, firstName: e.target.value } : x))} />
                    <div style={{ display: 'flex', gap: 10 }}>
                        <div style={{ flex: 1 }}>
                            <label style={label}>{t.birthMonth}</label>
                            <select style={input} value={k.month} onChange={e => set('kids', data.kids.map((x, j) => j === i ? { ...x, month: e.target.value } : x))}>
                                <option value="">—</option>
                                {Array.from({ length: 12 }, (_, m) => <option key={m + 1} value={m + 1}>{m + 1}</option>)}
                            </select>
                        </div>
                        <div style={{ flex: 1 }}>
                            <label style={label}>{t.birthYear}</label>
                            <select style={input} value={k.birthYear} onChange={e => set('kids', data.kids.map((x, j) => j === i ? { ...x, birthYear: e.target.value } : x))}>
                                <option value="">—</option>
                                {Array.from({ length: 19 }, (_, y) => { const v = new Date().getFullYear() - y; return <option key={v} value={v}>{v}</option>; })}
                            </select>
                        </div>
                    </div>
                    {!k.existing && <button type="button" onClick={() => set('kids', data.kids.filter((_, j) => j !== i))}
                        style={{ background: 'none', border: 'none', color: '#9C4A1F', fontWeight: 700, cursor: 'pointer', padding: '10px 0 0', fontFamily: 'Inter, sans-serif' }}>
                        {t.remove}
                    </button>}
                </div>
            ))}
            <button type="button" onClick={() => set('kids', [...data.kids, { id: crypto.randomUUID(), firstName: '', birthYear: '', month: '' }])}
                style={{ padding: '11px 18px', borderRadius: 999, border: '2px solid #1E6B4E', background: '#FFFAF5',
                    color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, cursor: 'pointer' }}>
                + {t.addChild}
            </button>
        </>
    );

    const experience = (
        <>
            <Title>{t.experience}</Title>
            <label style={label}>{t.ages}</label>
            <Chips>{AGE_GROUPS_ONB.map(a => (
                <Chip key={a} on={data.ageGroups.includes(a)} onClick={() => set('ageGroups', toggle(data.ageGroups, a))}>{t.ageLabels[a]}</Chip>
            ))}</Chips>
            <label style={label}>{t.years}</label>
            <Chips>{YEARS_ONB.map(y => (
                <Chip key={y} on={data.yearsExperience === y} onClick={() => set('yearsExperience', data.yearsExperience === y ? '' : y)}>{y}</Chip>
            ))}</Chips>
            <label style={label}>{t.bio}</label>
            <textarea style={{ ...input, minHeight: 96, resize: 'vertical' }} maxLength={800} value={data.bio}
                onChange={e => set('bio', e.target.value)} />
            <p style={hint}>{t.bioHint}</p>
            <label style={label}>{t.rate}</label>
            <input style={input} value={data.hourlyRate} inputMode="numeric" placeholder="$"
                onChange={e => set('hourlyRate', e.target.value.replace(/[^0-9]/g, ''))} />
            <label style={label}>{t.languages}</label>
            <Chips>{LANGUAGES_ONB.map(l => (
                <Chip key={l} on={data.languages.includes(l)} onClick={() => set('languages', toggle(data.languages, l))}>{l}</Chip>
            ))}</Chips>
        </>
    );

    const days = (
        <>
            <Title>{t.daysTitle}</Title>
            <p style={hint}>{t.daysHint}</p>
            <label style={label}>{t.days}</label>
            <Chips>{DAYS.map(d => (
                <Chip key={d} on={data.days.includes(d)} onClick={() => set('days', toggle(data.days, d))}>{t.dayLabels[d]}</Chip>
            ))}</Chips>
            <label style={label}>{t.blocks}</label>
            <Chips>{BLOCKS.map(b => (
                <Chip key={b} on={data.blocks.includes(b)} onClick={() => set('blocks', toggle(data.blocks, b))}>{t.blockLabels[b]}</Chip>
            ))}</Chips>
        </>
    );

    const screens = caregiver ? [confirm, interests, experience, days] : [confirm, interests, kids];
    const canNext = o.basicsOk; // every screen, so a hand-edited ?step= cannot outrun invalid basics

    return (
        <OnboardingLayout step={step} total={total} intent={data.intent}>
            <p style={{ ...hint, fontWeight: 700, color: '#1E6B4E', margin: '0 0 10px' }}>{t.stepOf(step + 1, total)}</p>
            {screens[step]}
            {o.saveError && (
                <p role="alert" style={{ background: '#FDF0EA', border: '1.5px solid #F8C3B3', borderRadius: 12,
                    padding: '12px 14px', color: '#7A3B24', fontFamily: 'Inter, sans-serif', fontSize: 14, marginTop: 16 }}>
                    {t.saveFailed}
                </p>
            )}
            <div style={{ display: 'flex', gap: 10, marginTop: 26 }}>
                {step > 0 && (
                    <button type="button" onClick={o.prevStep} style={{ padding: '14px 20px', borderRadius: 999,
                        border: '2px solid #8BD7C7', background: '#FFFAF5', color: '#1E6B4E',
                        fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, cursor: 'pointer' }}>{t.back}</button>
                )}
                <button type="button" disabled={!canNext || o.saving}
                    onClick={() => (last ? o.handleFinish() : o.nextStep())}
                    style={{ flex: 1, padding: '14px 20px', borderRadius: 999, border: 'none',
                        background: canNext ? '#1E6B4E' : '#CFC8BE', color: '#FFFAF5',
                        fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 15.5,
                        cursor: canNext ? 'pointer' : 'not-allowed' }}>
                    {o.saving ? t.saving : last ? t.finish : t.next}
                </button>
            </div>
            <button type="button" onClick={o.handleLater} disabled={o.saving || !data.intent}
                style={{ display: 'block', margin: '14px auto 0', background: 'none', border: 'none',
                    color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 14,
                    textDecoration: 'underline', cursor: 'pointer', padding: 8 }}>
                {t.later}
            </button>
        </OnboardingLayout>
    );
}
