import { useState, useEffect } from 'react';
import { User, Lock, Download, Trash2, LogOut, Mail, Phone, CheckCircle, Loader2, CheckCircle2, Check, Globe } from 'lucide-react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { changePassword, PASSWORD_SET_SIGN_IN } from '../../lib/auth/changePassword';
import { onboardingLang } from '../../lib/onboardingEsGate';
import SettingsCard from './SettingsCard';
import { setLangHint, strings, useLang } from '../../lib/i18n';
import type { Lang } from '../../lib/sitHelpers';

interface AccountPanelProps {
    displayEmail: string;
    displayPhone?: string;
    onPhoneChange?: (value: string) => void;
    onSave?: (data?: any) => void;
    saving?: boolean;
}

export default function AccountPanel({
    displayEmail,
    displayPhone,
    onPhoneChange,
    onSave,
    saving
}: AccountPanelProps) {
    // Password state
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [passwordSaving, setPasswordSaving] = useState(false);
    const [passwordError, setPasswordError] = useState('');
    const [passwordSuccess, setPasswordSuccess] = useState(false);
    const [forgotPasswordSent, setForgotPasswordSent] = useState(false);
    const [forgotPasswordError, setForgotPasswordError] = useState('');

    // Delete account state
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [deleteConfirmText, setDeleteConfirmText] = useState('');
    const [deleting, setDeleting] = useState(false);
    const [deleteError, setDeleteError] = useState('');

    // Sign out state
    const [signingOut, setSigningOut] = useState(false);

    // Language preference (Build #9): stored on the member row
    // (members.preferred_language) and drives the sitter-critical
    // surfaces + the transactional emails. Saving also updates the
    // device hint and notifies every mounted surface, so the app
    // flips language immediately — no reload.
    const lang = useLang();
    const S = strings(lang).settings;
    const P = strings(lang).password;
    const [langSaving, setLangSaving] = useState(false);
    const [langSaved, setLangSaved] = useState(false);
    const [langError, setLangError] = useState(false);

    const handleLanguageChange = async (next: Lang) => {
        if (next === lang || langSaving) return;
        setLangSaving(true);
        setLangError(false);
        setLangSaved(false);
        try {
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('No user found');
            const { error } = await supabase
                .from('members')
                .update({ preferred_language: next })
                .eq('auth_user_id', user.id);
            if (error) throw error;
            setLangHint(next);
            setLangSaved(true);
            setTimeout(() => setLangSaved(false), 4000);
        } catch (err) {
            console.error('Language save error:', err);
            setLangError(true);
        } finally {
            setLangSaving(false);
        }
    };

    // Email confirmation state (build #22): the "Verified" badge used
    // to render unconditionally. null = not yet known — no badge.
    const [emailConfirmed, setEmailConfirmed] = useState<boolean | null>(null);
    useEffect(() => {
        let cancelled = false;
        (async () => {
            const { data } = await supabase.auth.getUser();
            if (!cancelled) setEmailConfirmed(!!data.user?.email_confirmed_at);
        })();
        return () => { cancelled = true; };
    }, []);

    // ---- HANDLERS ----

    const getPasswordStrength = (password: string): { level: string; color: string; width: string } => {
        if (password.length === 0) return { level: '', color: '', width: '0%' };
        if (password.length < 12) return { level: 'Too short', color: 'bg-red-400', width: '20%' };

        let score = 0;
        if (password.length >= 12) score++;
        if (password.length >= 16) score++;
        if (/[A-Z]/.test(password)) score++;
        if (/[0-9]/.test(password)) score++;
        if (/[^A-Za-z0-9]/.test(password)) score++;

        if (score <= 2) return { level: 'Weak', color: 'bg-red-400', width: '40%' };
        if (score <= 3) return { level: 'Fair', color: 'bg-amber-400', width: '60%' };
        if (score <= 4) return { level: 'Good', color: 'bg-[#8bd7c7]', width: '80%' };
        return { level: 'Strong', color: 'bg-[#1e6b4e]', width: '100%' };
    };

    const handleUpdatePassword = async () => {
        setPasswordError('');
        setPasswordSuccess(false);

        if (!currentPassword) {
            setPasswordError('Please enter your current password.');
            return;
        }
        if (!newPassword || !confirmPassword) {
            setPasswordError('Please fill in all password fields.');
            return;
        }
        if (newPassword !== confirmPassword) {
            setPasswordError(P.errMismatch);
            return;
        }
        if (newPassword.length < 12) {
            setPasswordError(P.errTooShort);
            return;
        }

        // Password security (2026-12-02): the change runs through
        // the shared door (the change-password function), which
        // proves the current password, enforces the rules (12+,
        // breach corpus, last-5 reuse), records the replaced
        // password in the history window, and ends the account's
        // other sessions. This panel used to re-authenticate and
        // call updateUser directly, which enforced none of that.
        setPasswordSaving(true);
        const result = await changePassword(currentPassword, newPassword);
        setPasswordSaving(false);
        if (!result.ok) {
            setPasswordError(
                result.code === 'password_set_sign_in' ? PASSWORD_SET_SIGN_IN[onboardingLang(lang)]
                    : result.code === 'wrong_current' ? P.errWrongCurrent
                    : result.code === 'reused_current' || result.code === 'reused_recent' ? P.errReused
                    : result.code === 'breached' ? P.errBreached
                    : result.code === 'too_short' ? P.errTooShort
                    : P.errGeneric,
            );
            return;
        }

        setPasswordSuccess(true);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setTimeout(() => setPasswordSuccess(false), 5000);
    };


    const handleSignOut = async () => {
        setSigningOut(true);
        try {
            await supabase.auth.signOut();
            window.location.href = '/';
        } catch (err) {
            console.error('Sign out error:', err);
            setSigningOut(false);
        }
    };

    const handleDeleteAccount = async () => {
        if (deleteConfirmText !== 'DELETE') return;

        setDeleting(true);
        setDeleteError('');
        try {
            // Standard deletion flow: the request schedules permanent
            // removal 30 days out and signs the member out. Signing back
            // in during the grace period offers a one-tap cancel (handled
            // at sign-in). After the grace period, the
            // purge_deleted_accounts() database function removes the
            // member's own data and login, and anonymizes their side of
            // shared sit records.
            const { data: { user } } = await supabase.auth.getUser();
            if (!user) throw new Error('No user found');
            const requestedAt = new Date();
            const purgeAfter = new Date(requestedAt.getTime() + 30 * 24 * 60 * 60 * 1000);
            const { error } = await supabase
                .from('members')
                .update({
                    deletion_requested_at: requestedAt.toISOString(),
                    purge_after: purgeAfter.toISOString(),
                })
                .eq('id', user.id);
            if (error) throw error;
            await supabase.auth.signOut();
            window.location.href = '/';
        } catch (err: any) {
            console.error('Delete account error:', err);
            setDeleteError(err.message || 'Something went wrong. Please try again.');
            setDeleting(false);
        }
    };

    // Shared input style
    const inputStyle = {
        width: '100%',
        backgroundColor: 'white',
        border: '2px solid rgba(139,215,199,0.3)',
        borderRadius: '12px',
        padding: '12px 16px',
        color: '#1E6B4E',
        fontFamily: 'Comfortaa, sans-serif',
        fontSize: '14px',
        outline: 'none',
    };

    const inputWithIconStyle = {
        ...inputStyle,
        paddingLeft: '40px',
    };

    const buttonOutlineStyle = {
        padding: '10px 20px',
        border: '2px solid rgba(139,215,199,0.5)',
        borderRadius: '12px',
        color: '#1E6B4E',
        fontWeight: 600,
        fontSize: '14px',
        fontFamily: 'Comfortaa, sans-serif',
        backgroundColor: 'transparent',
        cursor: 'pointer',
        transition: 'all 0.2s',
    };

    const buttonPrimaryStyle = {
        padding: '12px 32px',
        backgroundColor: '#1E6B4E',
        color: 'white',
        fontWeight: 600,
        fontSize: '14px',
        fontFamily: 'Comfortaa, sans-serif',
        borderRadius: '50px',
        border: 'none',
        cursor: 'pointer',
        transition: 'all 0.2s',
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '24px', paddingBottom: '32px', maxWidth: '720px' }}>

            {/* === CONTACT INFORMATION === */}
            <SettingsCard title="Contact Information" icon={User}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    {/* Email */}
                    <div>
                        <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: '#1E6B4E', marginBottom: '6px' }}>
                            Email Address
                        </label>
                        <div style={{ display: 'flex', gap: '8px' }}>
                            <div style={{ position: 'relative', flex: 1 }}>
                                <input
                                    type="email"
                                    value={displayEmail}
                                    readOnly
                                    style={inputWithIconStyle}
                                />
                                <Mail size={18} color="#9CA3AF" style={{ position: 'absolute', left: '14px', top: '14px' }} />
                                {emailConfirmed && (
                                    <div style={{
                                        position: 'absolute', right: '12px', top: '10px',
                                        display: 'flex', alignItems: 'center', gap: '4px',
                                        padding: '2px 8px', borderRadius: '12px',
                                        backgroundColor: 'rgba(139,215,199,0.2)',
                                    }}>
                                        <CheckCircle size={12} color="#1E6B4E" />
                                        <span style={{ fontSize: '10px', fontWeight: 700, color: '#1E6B4E', textTransform: 'uppercase' }}>Verified</span>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Phone */}
                    <div>
                        <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: '#1E6B4E', marginBottom: '6px' }}>
                            Phone Number
                        </label>
                        <div style={{ display: 'flex', gap: '8px' }}>
                            <div style={{ position: 'relative', flex: 1 }}>
                                <input
                                    type="tel"
                                    value={displayPhone || ''}
                                    onChange={(e) => onPhoneChange?.(e.target.value)}
                                    placeholder="Add phone number"
                                    style={inputWithIconStyle}
                                />
                                <Phone size={18} color="#9CA3AF" style={{ position: 'absolute', left: '14px', top: '14px' }} />
                            </div>
                            <button
                                onClick={() => onSave?.({ phone: displayPhone })}
                                disabled={saving}
                                style={{
                                    ...buttonOutlineStyle,
                                    opacity: saving ? 0.5 : 1,
                                    cursor: saving ? 'not-allowed' : 'pointer',
                                }}
                            >
                                {saving ? 'Saving...' : 'Update'}
                            </button>
                        </div>
                    </div>
                </div>
            </SettingsCard>

            {/* === LANGUAGE (Build #9) === */}
            <SettingsCard title={S.languageTitle} icon={Globe}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: '#1E6B4E' }}>
                        {S.preferredLanguage}
                    </label>
                    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }} role="group" aria-label={S.preferredLanguage}>
                        {(['en', 'es'] as Lang[]).map((option) => {
                            const active = lang === option;
                            return (
                                <button
                                    key={option}
                                    type="button"
                                    onClick={() => handleLanguageChange(option)}
                                    disabled={langSaving}
                                    aria-pressed={active}
                                    style={{
                                        padding: '11px 26px',
                                        borderRadius: '50px',
                                        border: '2px solid #8BD7C7',
                                        backgroundColor: active ? '#1E6B4E' : 'transparent',
                                        color: active ? '#fff' : '#1E6B4E',
                                        fontWeight: 700,
                                        fontSize: '14px',
                                        fontFamily: 'Comfortaa, sans-serif',
                                        cursor: langSaving ? 'wait' : 'pointer',
                                        transition: 'all 0.2s',
                                    }}
                                >
                                    {option === 'en' ? S.english : S.espanol}
                                </button>
                            );
                        })}
                        {langSaving && (
                            <span style={{ fontSize: '13px', color: '#546E5C', alignSelf: 'center', fontFamily: 'Inter, sans-serif' }}>{S.saving}</span>
                        )}
                        {langSaved && !langSaving && (
                            <span style={{ fontSize: '13px', color: '#1E6B4E', alignSelf: 'center', fontFamily: 'Inter, sans-serif', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <Check size={14} /> {S.saved}
                            </span>
                        )}
                    </div>
                    {langError && (
                        <p role="alert" style={{ fontSize: '13px', color: '#B3261E', margin: 0, fontFamily: 'Inter, sans-serif' }}>{S.saveFailed}</p>
                    )}
                    <p style={{ fontSize: '13px', color: '#546E5C', lineHeight: 1.6, margin: 0, fontFamily: 'Inter, sans-serif' }}>
                        {S.languageNote}
                    </p>
                    <Link to="/guia" style={{ fontSize: '13px', fontWeight: 700, color: '#1E6B4E', fontFamily: 'Comfortaa, sans-serif' }}>
                        {S.languageGuideLink}
                    </Link>
                </div>
            </SettingsCard>

            {/* === CHANGE PASSWORD === */}
            <SettingsCard title="Change Password" icon={Lock}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    <div>
                        <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: '#1E6B4E', marginBottom: '6px' }}>
                            Current Password
                        </label>
                        <input
                            type="password"
                            value={currentPassword}
                            onChange={(e) => { setCurrentPassword(e.target.value); setPasswordError(''); }}
                            placeholder="Enter current password"
                            style={inputStyle}
                        />
                        <button
                            type="button"
                            onClick={async () => {
                                setForgotPasswordError('');
                                try {
                                    const { data: { user } } = await supabase.auth.getUser();
                                    if (!user?.email) {
                                        setForgotPasswordError("We couldn't find an email address for your account.");
                                        return;
                                    }
                                    // Password security (2026-12-02,
                                    // ship fast-follow #4): this button
                                    // used to call the vendor's
                                    // resetPasswordForEmail — the emailed
                                    // link flow that is broken vendor-side
                                    // (SU-574355) — and stranded members
                                    // at a dead link. It now files the
                                    // same support-reset request as the
                                    // sign-in page: a row in
                                    // password_reset_requests, and we
                                    // email a temporary password through
                                    // our own pipe.
                                    const { error } = await supabase
                                        .from('password_reset_requests')
                                        .insert({ email: user.email.trim().toLowerCase() });
                                    if (error) throw error;
                                    setForgotPasswordSent(true);
                                    setTimeout(() => setForgotPasswordSent(false), 10000);
                                } catch (err) {
                                    console.error('Error filing reset request:', err);
                                    setForgotPasswordError(P.forgotError);
                                }
                            }}
                            style={{
                                background: 'none',
                                border: 'none',
                                padding: '4px 0',
                                marginTop: '6px',
                                fontSize: '12px',
                                fontWeight: 500,
                                color: '#1E6B4E',
                                cursor: 'pointer',
                                fontFamily: 'Comfortaa, sans-serif',
                                textDecoration: 'none',
                            }}
                            onMouseOver={(e) => (e.currentTarget.style.textDecoration = 'underline')}
                            onMouseOut={(e) => (e.currentTarget.style.textDecoration = 'none')}
                        >
                            Forgot your password?
                        </button>
                        {forgotPasswordError && (
                            <div style={{
                                marginTop: '8px',
                                padding: '10px 14px',
                                backgroundColor: 'rgba(224,122,95,0.1)',
                                border: '1px solid rgba(224,122,95,0.4)',
                                borderRadius: '12px',
                                fontSize: '13px',
                                color: '#B3261E',
                                fontWeight: 500,
                            }} role="alert">
                                {forgotPasswordError}
                            </div>
                        )}
                        {forgotPasswordSent && (
                            <div style={{
                                marginTop: '8px',
                                padding: '10px 14px',
                                backgroundColor: 'rgba(139,215,199,0.15)',
                                border: '1px solid rgba(139,215,199,0.4)',
                                borderRadius: '12px',
                                fontSize: '13px',
                                color: '#1E6B4E',
                                fontWeight: 500,
                            }}>
                                {P.forgotSent}
                            </div>
                        )}
                    </div>
                    <div>
                        <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: '#1E6B4E', marginBottom: '6px' }}>
                            New Password
                        </label>
                        <input
                            type="password"
                            value={newPassword}
                            onChange={(e) => { setNewPassword(e.target.value); setPasswordError(''); }}
                            placeholder="Enter new password"
                            style={inputStyle}
                        />
                        <p style={{ fontSize: '12px', color: '#546E5C', lineHeight: 1.5, margin: '6px 0 0', fontFamily: 'Inter, sans-serif' }}>
                            {P.ruleHint}
                        </p>
                        {newPassword.length > 0 && (
                            <div className="mt-2">
                                <div className="h-1.5 bg-gray-200 rounded-full overflow-hidden">
                                    <div
                                        className={`h-full ${getPasswordStrength(newPassword).color} rounded-full transition-all duration-300`}
                                        style={{ width: getPasswordStrength(newPassword).width }}
                                    />
                                </div>
                                <p className={`text-xs mt-1 ${getPasswordStrength(newPassword).level === 'Strong' || getPasswordStrength(newPassword).level === 'Good' ? 'text-[#1e6b4e]' :
                                    getPasswordStrength(newPassword).level === 'Fair' ? 'text-amber-600' : 'text-[#B3261E]'
                                    }`}>
                                    {getPasswordStrength(newPassword).level}
                                </p>
                            </div>
                        )}
                    </div>
                    <div>
                        <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: '#1E6B4E', marginBottom: '6px' }}>
                            Confirm New Password
                        </label>
                        <input
                            type="password"
                            value={confirmPassword}
                            onChange={(e) => { setConfirmPassword(e.target.value); setPasswordError(''); }}
                            placeholder="Confirm new password"
                            style={inputStyle}
                        />
                        {confirmPassword.length > 0 && newPassword !== confirmPassword && (
                            <p className="text-xs text-[#B3261E] mt-1">Passwords do not match</p>
                        )}
                        {confirmPassword.length > 0 && newPassword === confirmPassword && (
                            <p className="text-xs text-[#1e6b4e] mt-1 flex items-center gap-1">
                                <Check className="w-3 h-3" /> Passwords match
                            </p>
                        )}
                    </div>

                    {passwordError && (
                        <div style={{
                            padding: '12px 16px',
                            borderRadius: '12px',
                            backgroundColor: 'rgba(224,122,95,0.1)',
                            color: '#9C4A1F',
                            fontSize: '13px',
                            fontWeight: 500,
                        }}>
                            {passwordError}
                        </div>
                    )}

                    {passwordSuccess && (
                        <div className="mt-3 p-3 bg-[#d8f5e5] rounded-xl text-sm text-[#1e6b4e] flex items-center gap-2">
                            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                            Password updated successfully.
                        </div>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: '8px' }}>
                        <button
                            onClick={handleUpdatePassword}
                            disabled={!currentPassword || !newPassword || !confirmPassword || newPassword !== confirmPassword || newPassword.length < 12 || passwordSaving}
                            style={{
                                ...buttonPrimaryStyle,
                                opacity: (!currentPassword || !newPassword || !confirmPassword || newPassword !== confirmPassword || newPassword.length < 12 || passwordSaving) ? 0.5 : 1,
                                cursor: (!currentPassword || !newPassword || !confirmPassword || newPassword !== confirmPassword || newPassword.length < 12 || passwordSaving) ? 'not-allowed' : 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                            }}
                        >
                            {passwordSaving && <Loader2 size={16} style={{ animation: 'spin 1s linear infinite' }} />}
                            {passwordSaving ? 'Updating...' : 'Update Password'}
                        </button>
                    </div>
                </div>
            </SettingsCard>

            {/* === DATA & PRIVACY === */}
            <SettingsCard title="Data & Privacy" icon={Download}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                    {/* Delete Account */}
                    <div>
                        {!showDeleteConfirm ? (
                            <>
                                <div style={{
                                    padding: '16px',
                                    backgroundColor: 'rgba(224,122,95,0.05)',
                                    border: '1px solid rgba(224,122,95,0.2)',
                                    borderRadius: '12px',
                                    marginBottom: '12px',
                                }}>
                                    <p style={{ fontSize: '13px', color: '#92400E', lineHeight: 1.6, margin: '0 0 8px' }}>
                                        <strong>How deletion works:</strong>
                                    </p>
                                    <ul style={{ fontSize: '13px', color: '#92400E', lineHeight: 1.6, margin: 0, paddingLeft: '18px' }}>
                                        <li>Your deletion is scheduled for <strong>30 days</strong> from today, and you will be signed out now.</li>
                                        <li>Changed your mind? Sign back in during those 30 days and you can cancel — nothing is removed yet.</li>
                                        <li>After the 30 days, we permanently remove your profile, your children&apos;s profiles, the messages you sent, and the photos you uploaded.</li>
                                        <li>Care you shared with another member stays in their history — the dates and the summary — with your name shown as &ldquo;Former member.&rdquo;</li>
                                    </ul>
                                </div>
                                <button
                                    onClick={() => setShowDeleteConfirm(true)}
                                    style={{
                                        width: '100%',
                                        padding: '12px',
                                        border: '2px solid rgba(224,122,95,0.3)',
                                        borderRadius: '50px',
                                        color: '#9C4A1F',
                                        fontWeight: 700,
                                        fontSize: '14px',
                                        fontFamily: 'Comfortaa, sans-serif',
                                        backgroundColor: 'transparent',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '8px',
                                        transition: 'all 0.2s',
                                    }}
                                >
                                    <Trash2 size={16} />
                                    Delete My Account
                                </button>
                            </>
                        ) : (
                            <div style={{
                                padding: '20px',
                                border: '2px solid rgba(224,122,95,0.3)',
                                borderRadius: '16px',
                                backgroundColor: 'rgba(224,122,95,0.03)',
                            }}>
                                <p style={{ fontSize: '14px', color: '#1E6B4E', fontWeight: 600, margin: '0 0 8px' }}>
                                    Schedule your account deletion?
                                </p>
                                <p style={{ fontSize: '13px', color: '#6B7280', margin: '0 0 16px', lineHeight: 1.5 }}>
                                    Type <strong>DELETE</strong> below to schedule it. You will be signed out, and your account will be permanently deleted 30 days from today unless you sign back in and cancel.
                                </p>
                                {deleteError && (
                                    <p role="alert" style={{ fontSize: '13px', color: '#B3261E', margin: '0 0 12px', lineHeight: 1.5 }}>
                                        {deleteError}
                                    </p>
                                )}
                                <input
                                    type="text"
                                    value={deleteConfirmText}
                                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                                    placeholder='Type "DELETE" to confirm'
                                    style={{
                                        ...inputStyle,
                                        marginBottom: '12px',
                                        borderColor: deleteConfirmText === 'DELETE' ? 'rgba(224,122,95,0.5)' : 'rgba(139,215,199,0.3)',
                                    }}
                                />
                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <button
                                        onClick={() => { setShowDeleteConfirm(false); setDeleteConfirmText(''); }}
                                        style={{
                                            ...buttonOutlineStyle,
                                            flex: 1,
                                        }}
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        onClick={handleDeleteAccount}
                                        disabled={deleteConfirmText !== 'DELETE' || deleting}
                                        style={{
                                            flex: 1,
                                            padding: '12px',
                                            // A11Y-C1: white on the old coral fill was 2.95:1;
                                            // the error red is 6.54:1 and reads as destructive.
                                            backgroundColor: deleteConfirmText === 'DELETE' ? '#B3261E' : '#D1D5DB',
                                            color: 'white',
                                            fontWeight: 700,
                                            fontSize: '14px',
                                            fontFamily: 'Comfortaa, sans-serif',
                                            borderRadius: '50px',
                                            border: 'none',
                                            cursor: deleteConfirmText === 'DELETE' && !deleting ? 'pointer' : 'not-allowed',
                                            transition: 'all 0.2s',
                                        }}
                                    >
                                        {deleting ? 'Scheduling...' : 'Schedule Deletion'}
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            </SettingsCard>

            {/* === SIGN OUT === */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '24px',
                border: '2px solid rgba(139,215,199,0.3)',
                borderRadius: '16px',
                backgroundColor: 'white',
            }}>
                <div>
                    <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#1E6B4E', margin: '0 0 4px' }}>Sign Out</h3>
                    <p style={{ fontSize: '13px', color: '#6B7280', margin: 0 }}>Sign out of your account on this device</p>
                </div>
                <button
                    onClick={handleSignOut}
                    disabled={signingOut}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        padding: '10px 24px',
                        border: '2px solid rgba(139,215,199,0.5)',
                        borderRadius: '50px',
                        color: '#1E6B4E',
                        fontWeight: 700,
                        fontSize: '14px',
                        fontFamily: 'Comfortaa, sans-serif',
                        backgroundColor: 'transparent',
                        cursor: signingOut ? 'not-allowed' : 'pointer',
                        opacity: signingOut ? 0.5 : 1,
                        transition: 'all 0.2s',
                    }}
                >
                    <LogOut size={16} />
                    {signingOut ? 'Signing out...' : 'Sign Out'}
                </button>
            </div>
        </div>
    );
}
