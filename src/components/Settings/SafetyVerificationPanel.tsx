import { useViewer } from '../../hooks/useViewer';

export default function SafetyVerificationPanel() {
    const { viewer, loading } = useViewer();
    // While the viewer loads, show a neutral state — never "Not
    // verified" first and the truth second (build #22, loading states
    // must not flash a false state).
    const emailVerified = !loading && (!!viewer?.user?.email_confirmed_at || !!viewer?.member?.email);


    return (
        <div style={{ maxWidth: '640px' }}>
            {/* Verification Status */}
            <div style={{
                backgroundColor: 'white',
                borderRadius: '16px',
                border: '1px solid rgba(139,215,199,0.3)',
                padding: '24px',
                marginBottom: '20px',
            }}>
                <h3 style={{ color: '#1e6b4e', fontSize: '18px', fontWeight: 700, marginBottom: '4px' }}>
                    Verification Status
                </h3>
                <p style={{ color: '#5f7c6b', fontSize: '13px', marginBottom: '20px' }}>
                    Opeari does not perform background checks or ID verification. Members are here through an invitation or a referral from someone who knows them — the items below simply show what is and is not in place today.
                </p>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {/* Email — Real */}
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '14px 16px',
                        borderRadius: '12px',
                        backgroundColor: emailVerified ? '#f0fdf4' : '#fafafa',
                        border: emailVerified ? '1px solid #bbf7d0' : '1px solid #e5e7eb',
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <div style={{
                                width: '32px', height: '32px', borderRadius: '50%',
                                backgroundColor: emailVerified ? '#1e6b4e' : '#e5e7eb',
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                            }}>
                                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="20 6 9 17 4 12" />
                                </svg>
                            </div>
                            <div>
                                <p style={{ fontSize: '14px', fontWeight: 600, color: '#1e6b4e' }}>Email Verification</p>
                                <p style={{ fontSize: '12px', color: '#5f7c6b' }}>
                                    {loading ? 'Checking…' : emailVerified ? 'Verified' : 'Not verified'}
                                </p>
                            </div>
                        </div>
                        {emailVerified && (
                            <span style={{
                                padding: '3px 10px', borderRadius: '12px',
                                backgroundColor: '#d8f5e5', color: '#1e6b4e',
                                fontSize: '11px', fontWeight: 600,
                            }}>
                                Complete
                            </span>
                        )}
                    </div>

                </div>
            </div>

            {/* How trust works — plain words, no tiers that don't exist */}
            <div style={{
                backgroundColor: 'white',
                borderRadius: '16px',
                border: '1px solid rgba(139,215,199,0.3)',
                padding: '24px',
                marginBottom: '20px',
            }}>
                <h3 style={{ color: '#1e6b4e', fontSize: '18px', fontWeight: 700, marginBottom: '4px' }}>
                    How Trust Works on Opeari
                </h3>
                <p style={{ color: '#546E5C', fontSize: '13px', lineHeight: 1.6, margin: 0 }}>
                    Opeari does not run background checks. Trust here comes from people who know you —
                    who invited you, who you are connected to, and the endorsements they write.
                    When you view a sitter, look at who you know in common and what their
                    endorsements say.
                </p>
            </div>


        </div>
    );
}
