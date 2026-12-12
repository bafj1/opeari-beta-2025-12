import { useRef, useState } from 'react'
import { strings, useLangHint } from '../../lib/i18n'
import { changePassword, PASSWORD_SET_SIGN_IN } from '../../lib/auth/changePassword'
import { onboardingLang } from '../../lib/onboardingEsGate'
import type { Lang } from '../../lib/sitHelpers'
import { useModalShell } from '../../hooks/useModalShell'

// Password security (2026-12-02): the forced set-your-password
// screen. AuthContext renders this INSTEAD of the app whenever the
// signed-in member's current password is a temporary one we issued
// (members.must_change_password) — the welcome/reset email's
// "change it right away" is no longer just a request; it is the
// door. The flag clears only inside the change-password function,
// so no other path can set a password and leave the temporary one
// alive behind it.
//
// Language follows the awaiting-approval screen's pattern (device
// hint + an on-screen switch): this may be a Spanish-first sitter's
// first task inside Opeari, and it is a security task, so it cannot
// be English-only.

function strengthOf(password: string): { color: string; width: string } {
    if (password.length === 0) return { color: '', width: '0%' }
    let score = 0
    if (password.length >= 12) score++
    if (password.length >= 16) score++
    if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++
    if (/[0-9]/.test(password)) score++
    if (/[^A-Za-z0-9]/.test(password)) score++
    if (score <= 1) return { color: 'bg-red-400', width: '25%' }
    if (score <= 2) return { color: 'bg-amber-400', width: '50%' }
    if (score <= 3) return { color: 'bg-[#8bd7c7]', width: '75%' }
    return { color: 'bg-[#1e6b4e]', width: '100%' }
}

export default function ForcePasswordChange({ onDone, onSignOut }: { onDone: () => void; onSignOut: () => void }) {
    // A11Y-F1: this screen replaces the app until the password is
    // changed, so it traps focus like the consent gate and offers
    // no Escape — the only ways out are its explicit buttons.
    const gateRef = useRef<HTMLDivElement>(null)
    useModalShell(gateRef, { initialFocus: 'container' })
    const [lang, setLang] = useLangHint()
    const P = strings(lang).password
    const SS = strings(lang).settings
    const [current, setCurrent] = useState('')
    const [next, setNext] = useState('')
    const [confirm, setConfirm] = useState('')
    const [show, setShow] = useState(false)
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState('')
    const [done, setDone] = useState(false)

    const toggleStyle = (active: boolean): React.CSSProperties => ({
        background: active ? '#1E6B4E' : '#fff',
        color: active ? '#fff' : '#1E6B4E',
        border: '2px solid #8BD7C7',
        fontSize: 12, fontWeight: 700, padding: '7px 16px', borderRadius: 50,
        cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
    })

    const inputStyle: React.CSSProperties = {
        width: '100%', boxSizing: 'border-box',
        backgroundColor: 'white',
        border: '2px solid rgba(139,215,199,0.4)',
        borderRadius: '12px', padding: '12px 16px',
        color: '#1E6B4E', fontFamily: 'Inter, sans-serif', fontSize: 14,
        outline: 'none',
    }
    const labelStyle: React.CSSProperties = {
        display: 'block', fontSize: 13, fontWeight: 600, color: '#1E6B4E',
        marginBottom: 6, fontFamily: 'Comfortaa, sans-serif',
    }

    const submit = async (e: React.FormEvent) => {
        e.preventDefault()
        setError('')
        if (next.length < 12) { setError(P.errTooShort); return }
        if (next !== confirm) { setError(P.errMismatch); return }
        setSaving(true)
        const result = await changePassword(current, next)
        if (result.ok) {
            setDone(true)
            setTimeout(onDone, 1400)
            return
        }
        setSaving(false)
        setError(
            result.code === 'password_set_sign_in' ? PASSWORD_SET_SIGN_IN[onboardingLang(lang)]
                : result.code === 'wrong_current' ? P.errWrongCurrentGate
                : result.code === 'reused_current' || result.code === 'reused_recent' ? P.errReused
                : result.code === 'breached' ? P.errBreached
                : result.code === 'too_short' ? P.errTooShort
                : P.errGeneric,
        )
    }

    const strength = strengthOf(next)

    return (
        <div style={{ minHeight: '100vh', background: '#FFFAF5', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20, fontFamily: 'Comfortaa, sans-serif' }}>
            <div ref={gateRef} role="dialog" aria-modal="true" aria-labelledby="pwsec-gate-title" tabIndex={-1} style={{ background: '#fff', border: '1px solid #8BD7C7', borderRadius: 20, boxShadow: '0 4px 16px rgba(0, 0, 0, 0.08)', padding: 28, maxWidth: 440, width: '100%', boxSizing: 'border-box' }}>
                <div style={{ display: 'flex', gap: 8, marginBottom: 16 }} role="group" aria-label="Language / Idioma">
                    <button type="button" onClick={() => setLang('en' as Lang)} style={toggleStyle(lang === 'en')}>{SS.english}</button>
                    <button type="button" onClick={() => setLang('es' as Lang)} style={toggleStyle(lang === 'es')}>{SS.espanol}</button>
                </div>

                {done ? (
                    <div style={{ textAlign: 'center', padding: '12px 0' }}>
                        <div style={{ width: 56, height: 56, background: '#d8f5e5', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
                            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#1E6B4E" strokeWidth={2.4}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                            </svg>
                        </div>
                        <h1 id="pwsec-gate-title" style={{ fontSize: 20, fontWeight: 700, color: '#1E6B4E', margin: '0 0 8px' }}>{P.successTitle}</h1>
                        <p style={{ fontSize: 14, color: '#546E5C', lineHeight: 1.6, margin: 0, fontFamily: 'Inter, sans-serif' }}>{P.successBody}</p>
                    </div>
                ) : (
                    <>
                        <h1 id="pwsec-gate-title" style={{ fontSize: 20, fontWeight: 700, color: '#1E6B4E', margin: '0 0 12px' }}>
                            {P.gateTitle}
                        </h1>
                        <p style={{ fontSize: 14, color: '#546E5C', lineHeight: 1.6, margin: '0 0 20px', fontFamily: 'Inter, sans-serif' }}>
                            {P.gateBody}
                        </p>
                        <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                            <div>
                                <label htmlFor="pwsec-current" style={labelStyle}>{P.currentLabel}</label>
                                <input
                                    id="pwsec-current"
                                    type={show ? 'text' : 'password'}
                                    value={current}
                                    onChange={(e) => { setCurrent(e.target.value); setError('') }}
                                    placeholder={P.currentPlaceholder}
                                    autoComplete="current-password"
                                    required
                                    style={inputStyle}
                                />
                            </div>
                            <div>
                                <label htmlFor="pwsec-new" style={labelStyle}>{P.newLabel}</label>
                                <div style={{ position: 'relative' }}>
                                    <input
                                        id="pwsec-new"
                                        type={show ? 'text' : 'password'}
                                        value={next}
                                        onChange={(e) => { setNext(e.target.value); setError('') }}
                                        placeholder={P.newPlaceholder}
                                        autoComplete="new-password"
                                        required
                                        style={{ ...inputStyle, paddingRight: 64 }}
                                    />
                                    <button
                                        type="button"
                                        onClick={() => setShow(!show)}
                                        style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#546E5C', fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif' }}
                                    >
                                        {show ? P.hide : P.show}
                                    </button>
                                </div>
                                {next.length > 0 && (
                                    <div style={{ height: 6, background: '#E5E7EB', borderRadius: 999, overflow: 'hidden', marginTop: 8 }}>
                                        <div className={strength.color} style={{ height: '100%', width: strength.width, transition: 'all 0.3s' }} />
                                    </div>
                                )}
                                <p style={{ fontSize: 12, color: '#546E5C', lineHeight: 1.5, margin: '8px 0 0', fontFamily: 'Inter, sans-serif' }}>
                                    {P.ruleHint}
                                </p>
                            </div>
                            <div>
                                <label htmlFor="pwsec-confirm" style={labelStyle}>{P.confirmLabel}</label>
                                <input
                                    id="pwsec-confirm"
                                    type={show ? 'text' : 'password'}
                                    value={confirm}
                                    onChange={(e) => { setConfirm(e.target.value); setError('') }}
                                    placeholder={P.confirmPlaceholder}
                                    autoComplete="new-password"
                                    required
                                    style={inputStyle}
                                />
                            </div>

                            {error && (
                                <div role="alert" style={{ padding: '10px 14px', backgroundColor: 'rgba(224,122,95,0.1)', border: '1px solid rgba(224,122,95,0.4)', borderRadius: 12, fontSize: 13, color: '#B3261E', fontWeight: 500, fontFamily: 'Inter, sans-serif' }}>
                                    {error}
                                </div>
                            )}

                            <button
                                type="submit"
                                disabled={saving || !current || !next || !confirm}
                                style={{ background: '#1E6B4E', color: '#fff', border: 'none', fontSize: 14, fontWeight: 700, padding: '12px 24px', borderRadius: 50, cursor: saving ? 'wait' : 'pointer', opacity: saving || !current || !next || !confirm ? 0.55 : 1, fontFamily: 'Comfortaa, sans-serif' }}
                            >
                                {saving ? P.submitting : P.submit}
                            </button>
                            <button
                                type="button"
                                onClick={onSignOut}
                                style={{ background: '#fff', color: '#1E6B4E', border: '2px solid #8BD7C7', fontSize: 14, fontWeight: 700, padding: '12px 24px', borderRadius: 50, cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif' }}
                            >
                                {P.signOut}
                            </button>
                        </form>
                    </>
                )}
            </div>
        </div>
    )
}
