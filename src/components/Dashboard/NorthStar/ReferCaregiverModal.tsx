import { useState, useEffect } from 'react';
import { X, Mail, Check, Copy, Loader2 } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import ModalShell from '../../common/ModalShell';

interface ReferCaregiverModalProps {
    isOpen: boolean;
    onClose: () => void;
    userId: string;
    onSuccess?: () => void;
}

interface CaregiverResult {
    id: string;
    first_name: string;
    last_name: string;
    avatar_url: string | null;
    zip_code: string | null;
    role: string;
}

type TabType = 'search' | 'invite';

export function ReferCaregiverModal({ isOpen, onClose, userId, onSuccess }: ReferCaregiverModalProps) {
    const [activeTab, setActiveTab] = useState<TabType>('search');

    // Search tab state
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState<CaregiverResult[]>([]);
    const [isSearching, setIsSearching] = useState(false);
    const [selectedCaregiver, setSelectedCaregiver] = useState<CaregiverResult | null>(null);

    // Invite tab state
    const [inviteEmail, setInviteEmail] = useState('');
    const [inviteName, setInviteName] = useState('');

    // Build #6: the member's own referral code — the drafted
    // message carries her personal waitlist link, so when the
    // sitter joins through it, the referral attaches to her
    // waitlist row as a fact (and lands her in the referral lane).
    const [myReferralCode, setMyReferralCode] = useState<string | null>(null);

    // Shared state. Stars are settled out (2026-12-02): a
    // referral is the relationship and the words, never a
    // rating — no rating state exists, and both inserts below
    // write rating as null.
    const [relationship, setRelationship] = useState('personal');
    const [note, setNote] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState(false);
    const [copied, setCopied] = useState(false);



    useEffect(() => {
        if (!isOpen || !userId || myReferralCode !== null) return;
        let active = true;
        (async () => {
            const { data } = await supabase
                .from('members')
                .select('referral_code')
                .eq('id', userId)
                .maybeSingle();
            if (active) setMyReferralCode((data?.referral_code || '').trim());
        })();
        return () => { active = false; };
    }, [isOpen, userId, myReferralCode]);

    useEffect(() => {
        // Don't search until at least 2 characters
        if (searchQuery.trim().length < 2) {
            setSearchResults([]);
            return;
        }

        // Debounce: wait 300ms after user stops typing
        const debounceTimer = setTimeout(async () => {
            setIsSearching(true);
            setError(null);
            try {
                const { data, error } = await supabase
                    .from('members')
                    .select('id, first_name, last_name, role, avatar_url, zip_code')
                    .or(`first_name.ilike.%${searchQuery}%,last_name.ilike.%${searchQuery}%`)
                    .limit(5);

                if (error) throw error;
                setSearchResults(data || []);
            } catch (err) {
                console.error('Search error:', err);
                setSearchResults([]);
                // Don't show UI error for search failure, just empty results
            } finally {
                setIsSearching(false);
            }
        }, 300);

        // Cleanup: cancel previous timer if user keeps typing
        return () => clearTimeout(debounceTimer);
    }, [searchQuery]);

    if (!isOpen) return null;

    // Cleanup handleSearch as it's no longer used manually
    // kept logic inside useEffect

    const handleSubmitReferral = async () => {
        setIsSubmitting(true);
        setError(null);

        try {
            if (activeTab === 'search' && selectedCaregiver) {
                // Create referral for existing caregiver
                const { error: insertError } = await supabase
                    .from('caregiver_referrals')
                    .insert({
                        caregiver_id: selectedCaregiver.id,
                        referrer_id: userId,
                        rating: null,
                        relationship,
                        note: note.trim() || null
                    });

                if (insertError) {
                    if (insertError.code === '23505') {
                        throw new Error('You have already referred this caregiver');
                    }
                    throw insertError;
                }

                // Also create an endorsement for the existing
                // caregiver — when there are words to carry. The
                // note is the endorsement now that stars are out.
                if (note.trim()) {
                    try {
                        await supabase
                            .from('endorsements')
                            .insert({
                                endorser_id: userId,
                                recipient_id: selectedCaregiver.id,
                                rating: null,
                                relationship: relationship || null,
                                note: note.trim(),
                                source: 'referral',
                            });
                    } catch (endorseErr) {
                        console.error('Error creating endorsement:', endorseErr);
                    }
                }

                setSuccess(true);
                setTimeout(() => {
                    onSuccess?.();
                    onClose();
                }, 1500);

            } else if (activeTab === 'invite' && inviteEmail) {
                // What actually happens here (and all the success copy
                // may claim): a pending record is written to `invites`,
                // and the endorsement is saved under the invitee's
                // email — it attaches to their profile when they join
                // with that email. Opeari sends NO email for this flow;
                // there is no sender or trigger on the invites table.
                const email = inviteEmail.toLowerCase().trim();
                let saved = false;

                const { error: inviteError } = await supabase
                    .from('invites')
                    .insert({
                        inviter_id: userId,
                        invitee_email: email,
                        status: 'pending'
                    });

                if (inviteError) {
                    if (inviteError.code === '23505') {
                        throw new Error('You have already referred this email');
                    }
                    console.error('Referral record error:', inviteError);
                } else {
                    saved = true;
                }

                // The endorsement under their email is the piece that
                // reaches them when they join — save it whenever there
                // are words to save. By-email endorsements start
                // hidden (the data layer requires it): they attach
                // on signup and the recipient chooses to show theirs.
                if (note.trim()) {
                    const { error: endorseError } = await supabase
                        .from('endorsements')
                        .insert({
                            endorser_id: userId,
                            endorser_name: null, // Will be filled from member data
                            recipient_email: email,
                            rating: null,
                            relationship: relationship || null,
                            note: note.trim(),
                            source: 'referral',
                            is_visible: false,
                        });
                    if (endorseError) {
                        console.error('Error creating endorsement:', endorseError);
                    } else {
                        saved = true;
                    }
                }

                if (!saved) {
                    throw new Error('We could not save your referral. Please try again.');
                }

                // No auto-close on this tab: the success state hands
                // the member a message to send herself, and she needs
                // time to copy it.
                setSuccess(true);
                onSuccess?.();
            }
        } catch (err: any) {
            console.error('Submit error:', err);
            setError(err.message || 'Failed to submit referral');
        } finally {
            setIsSubmitting(false);
        }
    };

    const canSubmit = activeTab === 'search'
        ? selectedCaregiver !== null
        : inviteEmail.trim().length > 0;

    const resetForm = () => {
        setSearchQuery('');
        setSearchResults([]);
        setSelectedCaregiver(null);
        setInviteEmail('');
        setInviteName('');
        setRelationship('personal');
        setNote('');
        setError(null);
        setSuccess(false);
        setCopied(false);
    };

    const handleClose = () => {
        resetForm();
        onClose();
    };

    // The invite is member-sent: Opeari emails nothing, so the success
    // state hands the member a ready-to-send message (the same pattern
    // as InvitePrompt's drafted message) instead of claiming a send.
    // Build #6: the message carries the member's personal waitlist
    // link — joining through it attaches this referral to the
    // sitter's waitlist row, on top of the endorsement saved here.
    const referralLink = myReferralCode
        ? `${window.location.origin}/waitlist?ref=${myReferralCode}`
        : `${window.location.origin}/waitlist`;
    const inviteMessage =
        `Hi${inviteName.trim() ? ' ' + inviteName.trim() : ''} — I just recommended you on Opeari (opeari.com), ` +
        'a neighborhood childcare platform where families find sitters through people they trust. ' +
        'My endorsement is saved under your email and will show on your profile when you join. ' +
        (myReferralCode
            ? `Join the waitlist here: ${referralLink} — it attaches my referral to your request. `
            : `Join the waitlist here: ${referralLink}. `) +
        'I think you would be a great fit.';

    const copyInviteMessage = async () => {
        try {
            await navigator.clipboard.writeText(inviteMessage);
        } catch {
            const input = document.createElement('input');
            input.value = inviteMessage;
            document.body.appendChild(input);
            input.select();
            document.execCommand('copy');
            document.body.removeChild(input);
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
            {/* Backdrop */}
            <div
                className="absolute inset-0 bg-black/50"
                onClick={handleClose}
            />

            {/* Modal — A11Y-F1: ModalShell gives it dialog semantics,
                focus trap and Escape-to-close; initial focus stays
                with the search field's existing autoFocus. */}
            <ModalShell labelledBy="refer-caregiver-title" onEscape={handleClose} initialFocus="none" className="relative bg-white rounded-2xl shadow-xl w-full max-w-md mx-4 max-h-[90vh] overflow-hidden flex flex-col">
                {/* Header */}
                <div className="flex items-center justify-between p-4 border-b border-gray-100">
                    <h2 id="refer-caregiver-title" className="text-lg font-semibold text-gray-900" style={{ fontFamily: 'Comfortaa, cursive' }}>
                        Refer a Caregiver
                    </h2>
                    <button
                        onClick={handleClose}
                        aria-label="Close"
                        className="p-1 hover:bg-gray-100 rounded-full transition-colors"
                    >
                        <X className="w-5 h-5 text-gray-500" />
                    </button>
                </div>

                {/* Success State */}
                {success ? (
                    activeTab === 'search' ? (
                        <div className="p-8 text-center">
                            <div className="w-16 h-16 bg-[#1E6B4E]/10 rounded-full flex items-center justify-center mx-auto mb-4">
                                <Check className="w-8 h-8 text-[#1E6B4E]" />
                            </div>
                            <h3 className="text-lg font-medium text-gray-900 mb-2">
                                Referral Submitted!
                            </h3>
                            <p className="text-gray-600">
                                Your referral helps build trust in the community.
                            </p>
                        </div>
                    ) : (
                        <div className="p-6 overflow-y-auto">
                            <div className="text-center">
                                <div className="w-16 h-16 bg-[#1E6B4E]/10 rounded-full flex items-center justify-center mx-auto mb-4">
                                    <Check className="w-8 h-8 text-[#1E6B4E]" />
                                </div>
                                <h3 className="text-lg font-medium text-gray-900 mb-2">
                                    Referral saved
                                </h3>
                                <p className="text-gray-600">
                                    Opeari does not send email invitations, so {inviteEmail.toLowerCase().trim()} will
                                    not hear from us. Your referral is saved under their email, and your
                                    endorsement will show on their profile when they join.
                                    {myReferralCode && ' When they join through your link below, your referral is attached to their request too.'}
                                </p>
                                <p className="text-gray-600 mt-3">
                                    Want them to know now? Send them a message yourself:
                                </p>
                            </div>
                            <div className="mt-4 rounded-xl border border-[#8BD7C7] bg-[#FFFAF5] p-4">
                                <p className="text-sm text-gray-700" style={{ lineHeight: 1.6 }}>
                                    {inviteMessage}
                                </p>
                                <button
                                    type="button"
                                    onClick={copyInviteMessage}
                                    className="mt-3 inline-flex items-center gap-2 rounded-full border-2 border-[#8BD7C7] bg-white px-4 py-2 text-sm font-bold text-[#1E6B4E] transition-colors hover:bg-[#8BD7C7]/20"
                                    style={{ fontFamily: 'Comfortaa, sans-serif' }}
                                >
                                    {copied ? (
                                        <><Check className="w-4 h-4" /> Copied</>
                                    ) : (
                                        <><Copy className="w-4 h-4" /> Copy message</>
                                    )}
                                </button>
                            </div>
                            {/* Pass-it-on QR (2026-12-06): the show-your-phone
                                twin of the copy button above — the code opens
                                the public referral page on the other person's
                                phone, ready for a referral of their own. The
                                asset encodes the canonical URL only (no member
                                code), so it is safe to show or screenshot. */}
                            <div className="mt-4 rounded-xl border border-[#8BD7C7] bg-[#FFFAF5] p-4 text-center">
                                <p className="text-sm font-bold text-[#1E6B4E]" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
                                    In person instead?
                                </p>
                                <p className="text-sm text-gray-600 mt-1">
                                    Show them this code — it opens the referral page on their phone.
                                </p>
                                <img src="/refer-qr.svg" alt="QR code that opens the Opeari referral page" width={144} height={144} className="mx-auto mt-3" />
                            </div>
                            <button
                                type="button"
                                onClick={handleClose}
                                className="mt-4 w-full py-3 bg-[#8bd7c7] text-[#1E6B4E] rounded-xl font-bold hover:bg-[#79c9b8] transition-colors"
                            >
                                Done
                            </button>
                        </div>
                    )
                ) : (
                    <>
                        {/* Tabs */}
                        <div className="flex border-b border-gray-100">
                            <button
                                onClick={() => setActiveTab('search')}
                                className={`flex-1 py-3 text-sm font-medium transition-colors ${activeTab === 'search'
                                    ? 'text-[#1E6B4E] border-b-2 border-[#1E6B4E]'
                                    : 'text-gray-500 hover:text-gray-700'
                                    }`}
                            >
                                Find on Opeari
                            </button>
                            <button
                                onClick={() => setActiveTab('invite')}
                                className={`flex-1 py-3 text-sm font-medium transition-colors ${activeTab === 'invite'
                                    ? 'text-[#1E6B4E] border-b-2 border-[#1E6B4E]'
                                    : 'text-gray-500 hover:text-gray-700'
                                    }`}
                            >
                                <Mail className="w-4 h-4 inline mr-2" />
                                Not on Opeari?
                            </button>
                        </div>

                        {/* Content */}
                        <div className="p-4 overflow-y-auto flex-1">
                            {activeTab === 'search' ? (
                                <div className="space-y-4">
                                    {/* Search Input */}
                                    <div className="relative group">
                                        <input
                                            type="text"
                                            name={`opeari-member-lookup-${Date.now()}`}
                                            id={`opeari-member-lookup-${Date.now()}`}
                                            autoComplete="new-password"
                                            autoCorrect="off"
                                            autoCapitalize="off"
                                            spellCheck={false}
                                            data-form-type="other"
                                            data-lpignore="true"
                                            data-1p-ignore="true"
                                            aria-autocomplete="none"
                                            value={searchQuery}
                                            onChange={(e) => setSearchQuery(e.target.value)}
                                            placeholder="Type a name..."
                                            autoFocus
                                            className="opeari-plain-input"
                                            style={{
                                                WebkitAppearance: 'none',
                                                MozAppearance: 'none',
                                                appearance: 'none',
                                                width: '100%',
                                                padding: '12px 16px',
                                                border: '1.5px solid #D1D5DB',
                                                borderRadius: '8px',
                                                fontFamily: "'Comfortaa', sans-serif",
                                                fontSize: '14px',
                                                color: '#1E6B4E',
                                                backgroundColor: '#fffaf5',
                                                outline: 'none',
                                            }}
                                            onFocus={(e) => {
                                                e.target.style.borderColor = '#8bd7c7';
                                                e.target.style.boxShadow = '0 0 0 2px rgba(139, 215, 199, 0.3)';
                                            }}
                                            onBlur={(e) => {
                                                e.target.style.borderColor = '#D1D5DB';
                                                e.target.style.boxShadow = 'none';
                                            }}
                                        />

                                        {/* Show loading state */}
                                        {isSearching && (
                                            <p style={{ color: '#546E5C', fontSize: '13px', padding: '8px 0' }}>
                                                Searching...
                                            </p>
                                        )}

                                        {/* Show results */}
                                        <div className="mt-2 space-y-1">
                                            {searchResults.map((member) => (
                                                <div
                                                    key={member.id}
                                                    onClick={() => setSelectedCaregiver(member)}
                                                    style={{
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: '12px',
                                                        padding: '10px 12px',
                                                        cursor: 'pointer',
                                                        borderRadius: '8px',
                                                        backgroundColor: selectedCaregiver?.id === member.id ? '#f0faf6' : 'transparent',
                                                        border: selectedCaregiver?.id === member.id ? '1px solid #1E6B4E' : '1px solid transparent'
                                                    }}
                                                    onMouseEnter={(e) => {
                                                        if (selectedCaregiver?.id !== member.id) e.currentTarget.style.backgroundColor = '#f9f9f9';
                                                    }}
                                                    onMouseLeave={(e) => {
                                                        if (selectedCaregiver?.id !== member.id) e.currentTarget.style.backgroundColor = 'transparent';
                                                    }}
                                                >
                                                    {/* Avatar or Opeari logo placeholder */}
                                                    <img
                                                        src={member.avatar_url || '/icon.svg'} // Fallback icon if needed, or use placeholder logic
                                                        alt=""
                                                        onError={(e) => {
                                                            // Fallback to initial if image fails or is missing
                                                            e.currentTarget.style.display = 'none';
                                                            e.currentTarget.nextElementSibling?.removeAttribute('style'); // Show initial div if image hidden? 
                                                            // Actually, simpler to just use the div with initial if no url
                                                        }}
                                                        style={{
                                                            width: 36, height: 36, borderRadius: '50%',
                                                            display: member.avatar_url ? 'block' : 'none',
                                                            objectFit: 'cover'
                                                        }}
                                                    />
                                                    {!member.avatar_url && (
                                                        <div style={{
                                                            width: 36, height: 36, borderRadius: '50%',
                                                            backgroundColor: '#e6f4f1', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                                            color: '#1E6B4E', fontWeight: 600, fontSize: '14px'
                                                        }}>
                                                            {member.first_name[0]}
                                                        </div>
                                                    )}

                                                    <div>
                                                        <p style={{ fontWeight: 600, color: '#1E6B4E', margin: 0 }}>
                                                            {member.first_name} {member.last_name?.charAt(0)}.
                                                        </p>
                                                        <p style={{ fontSize: '13px', color: '#6B7280', margin: 0 }}>
                                                            {member.role === 'family' ? 'Parent' : member.role === 'caregiver' ? 'Caregiver' : (member.role === 'test' ? '' : member.role)}
                                                        </p>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>

                                        {/* No results message */}
                                        {searchQuery.length >= 2 && !isSearching && searchResults.length === 0 && (
                                            <p style={{ color: '#6B7280', fontSize: '13px', textAlign: 'center', padding: '16px 0' }}>
                                                No members found. You can refer them under the Not on Opeari? tab instead.
                                            </p>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                <div className="space-y-4">
                                    {/* Email Input */}
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">
                                            Email Address *
                                        </label>
                                        <input
                                            type="email"
                                            value={inviteEmail}
                                            onChange={(e) => setInviteEmail(e.target.value)}
                                            placeholder="caregiver@email.com"
                                            className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E6B4E]/20 focus:border-[#1E6B4E]"
                                        />
                                    </div>

                                    {/* Name Input (optional) */}
                                    <div>
                                        <label className="block text-sm font-medium text-gray-700 mb-1">
                                            Their Name (optional)
                                        </label>
                                        <input
                                            type="text"
                                            value={inviteName}
                                            onChange={(e) => setInviteName(e.target.value)}
                                            placeholder="First name"
                                            className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E6B4E]/20 focus:border-[#1E6B4E]"
                                        />
                                    </div>
                                </div>
                            )}

                            {/* Shared Fields */}
                            <div className="mt-6 space-y-4 pt-4 border-t border-gray-100">
                                {/* Relationship */}
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-2">
                                        How do you know them?
                                    </label>
                                    <div className="flex flex-wrap gap-2">
                                        {[
                                            { value: 'personal', label: 'Used personally' },
                                            { value: 'friend', label: 'Friend recommended' },
                                            { value: 'neighbor', label: 'Neighbor' },
                                            { value: 'other', label: 'Other' }
                                        ].map((option) => (
                                            <button
                                                key={option.value}
                                                onClick={() => setRelationship(option.value)}
                                                className={`px-3 py-1.5 rounded-full text-sm transition-colors ${relationship === option.value
                                                    ? 'bg-[#1E6B4E] text-white'
                                                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                                    }`}
                                            >
                                                {option.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {/* Note */}
                                <div>
                                    <label className="block text-sm font-medium text-gray-700 mb-1">
                                        Why do you recommend them? (optional)
                                    </label>
                                    <textarea
                                        value={note}
                                        onChange={(e) => setNote(e.target.value)}
                                        placeholder="They're great with toddlers..."
                                        rows={2}
                                        className="w-full px-3 py-2 border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#1E6B4E]/20 focus:border-[#1E6B4E] resize-none"
                                    />
                                </div>
                            </div>

                            {/* Error */}
                            {error && (
                                <div className="mt-4 p-3 bg-red-50 text-red-700 rounded-lg text-sm">
                                    {error}
                                </div>
                            )}
                        </div>

                        {/* Footer */}
                        <div className="p-4 border-t border-gray-100">
                            <button
                                onClick={handleSubmitReferral}
                                disabled={!canSubmit || isSubmitting}
                                className="w-full py-3 bg-[#8bd7c7] text-[#1E6B4E] rounded-xl font-bold hover:bg-[#79c9b8] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-colors"
                            >
                                {isSubmitting ? (
                                    <>
                                        <Loader2 className="w-4 h-4 animate-spin" />
                                        Submitting...
                                    </>
                                ) : activeTab === 'search' ? (
                                    'Submit Referral'
                                ) : (
                                    'Save referral'
                                )}
                            </button>
                        </div>
                    </>
                )}
            </ModalShell>
        </div>
    );
}
