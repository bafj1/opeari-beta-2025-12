import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { childrenAgesOnly, describeNeedSchedule, kindLabel, rateText } from '../lib/sitHelpers';

// Public landing for an invite tied to one specific care need.
// Preview rules: inviter first name + last initial, kids count +
// ages (chunk 2 — names never appear before acceptance), date/time
// window, neighborhood, kind, suggested rate — never
// the address, notes, or health details. Joining is a request: Breada
// approves new members personally, and once approved, this request is
// waiting in the new member's requests (see claim_event_invites).

interface InvitePreview {
    found: boolean;
    status?: string;
    inviter_name?: string;
    inviter_first_name?: string;
    children_display?: string | null;
    neighborhood?: string | null;
    kind?: string | null;
    care_type?: string | null;
    title?: string | null;
    hourly_rate?: number | string | null;
    start_date?: string | null;
    end_date?: string | null;
    start_time?: string | null;
    end_time?: string | null;
    duration_type?: string | null;
    days_needed?: string[] | null;
    cadence?: string | null;
}

export default function EventInvite() {
    const { token } = useParams<{ token: string }>();
    const { user } = useAuth();
    const navigate = useNavigate();
    const [preview, setPreview] = useState<InvitePreview | null>(null);
    const [loading, setLoading] = useState(true);
    const [claimed, setClaimed] = useState(false);
    // Build #1 (invite-claim binding): a claim now requires the
    // signed-in member's email or phone to match the address this
    // invite was sent to. -1 from the RPC means the link is real but
    // it was sent to someone else — say so plainly below.
    const [mismatch, setMismatch] = useState(false);

    useEffect(() => {
        if (!token) { setLoading(false); return; }
        (async () => {
            const { data } = await supabase.rpc('get_event_invite_preview', { p_token: token });
            setPreview((data as InvitePreview) || { found: false });
            setLoading(false);
        })();
    }, [token]);

    // Already signed in (and approved, so a member row exists): claim
    // right here so the request is waiting immediately.
    useEffect(() => {
        if (!token || !user || !preview?.found || preview.status === 'claimed') {
            if (preview?.status === 'claimed') setClaimed(true);
            return;
        }
        (async () => {
            const { data } = await supabase.rpc('claim_event_invites', { p_token: token });
            if (typeof data === 'number' && data > 0) setClaimed(true);
            if (typeof data === 'number' && data === -1) setMismatch(true);
        })();
    }, [token, user, preview]);

    const join = () => {
        if (token) localStorage.setItem('opeari_event_invite_token', token);
        navigate('/waitlist');
    };

    const childrenAges = preview?.found ? childrenAgesOnly(preview as any) : null;
    const schedule = preview?.found ? describeNeedSchedule(preview as any) : '';
    const rate = preview?.found ? rateText(preview.hourly_rate) : null;
    const kind = preview?.found ? kindLabel(preview as any) : null;

    return (
        <div style={{ background: '#FFFAF5', minHeight: '60vh', fontFamily: 'Inter, sans-serif' }}>
            <Helmet>
                <title>You are invited | Opeari</title>
            </Helmet>
            <div style={{ maxWidth: 560, margin: '0 auto', padding: '48px 20px 72px' }}>
                {loading ? (
                    <p style={{ color: '#546E5C', fontSize: 15, textAlign: 'center' }}>Loading your invitation…</p>
                ) : !preview?.found ? (
                    <div style={{ background: '#fff', border: '1px solid #8BD7C7', borderRadius: 24, padding: 28, textAlign: 'center', boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)' }}>
                        <h1 style={{ fontFamily: 'Comfortaa, sans-serif', fontSize: 22, color: '#1E6B4E', margin: '0 0 10px' }}>
                            This invite link doesn't look right
                        </h1>
                        <p style={{ color: '#546E5C', fontSize: 14, lineHeight: 1.6, margin: '0 0 18px' }}>
                            It may have been copied incompletely. Ask the person who sent it to share it again — or come see what Opeari is about.
                        </p>
                        <Link to="/" style={{ color: '#1E6B4E', fontWeight: 700, fontSize: 14 }}>Go to Opeari</Link>
                    </div>
                ) : (
                    <div style={{ background: '#fff', border: '1px solid #8BD7C7', borderRadius: 24, padding: 28, boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)' }}>
                        <p style={{ fontSize: 12, fontWeight: 700, letterSpacing: 1, textTransform: 'uppercase', color: '#546E5C', margin: '0 0 10px' }}>
                            A childcare invitation
                        </p>
                        <h1 style={{ fontFamily: 'Comfortaa, sans-serif', fontSize: 24, lineHeight: 1.35, color: '#1E6B4E', margin: '0 0 14px' }}>
                            {preview.inviter_name} invited you to help with childcare
                        </h1>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 7, fontSize: 15, color: '#2F3E34', marginBottom: 20 }}>
                            {schedule && (
                                <p style={{ margin: 0 }}>
                                    <span style={{ color: '#546E5C', fontWeight: 600 }}>When: </span>{schedule}
                                </p>
                            )}
                            {childrenAges && (
                                <p style={{ margin: 0 }}>
                                    <span style={{ color: '#546E5C', fontWeight: 600 }}>Children: </span>{childrenAges}
                                </p>
                            )}
                            {preview.neighborhood && (
                                <p style={{ margin: 0 }}>
                                    <span style={{ color: '#546E5C', fontWeight: 600 }}>Where: </span>{preview.neighborhood}
                                </p>
                            )}
                            {(kind || rate) && (
                                <p style={{ margin: 0 }}>
                                    <span style={{ color: '#546E5C', fontWeight: 600 }}>Care: </span>
                                    {[kind, rate].filter(Boolean).join(' · ')}
                                </p>
                            )}
                        </div>

                        {claimed ? (
                            <div>
                                <p style={{ fontSize: 14, color: '#2F3E34', lineHeight: 1.6, margin: '0 0 16px' }}>
                                    Good news — this request is already waiting in your requests. You can review it and accept it there.
                                </p>
                                <Link
                                    to="/village"
                                    style={{
                                        display: 'inline-block', background: '#1E6B4E', color: '#fff',
                                        fontSize: 14, fontWeight: 700, padding: '13px 26px', borderRadius: 50,
                                        textDecoration: 'none', fontFamily: 'Comfortaa, sans-serif',
                                    }}
                                >
                                    See my requests
                                </Link>
                            </div>
                        ) : (
                            <div>
                                {mismatch && (
                                    <p style={{ fontSize: 14, color: '#B3261E', lineHeight: 1.6, margin: '0 0 14px' }}>
                                        This invite was sent to a different email address or phone number than the account you are signed in with. Sign in with the address it was sent to — or ask the sender to send it to this one instead.
                                    </p>
                                )}
                                <p style={{ fontSize: 14, color: '#546E5C', lineHeight: 1.6, margin: '0 0 18px' }}>
                                    Request to join — once {preview.inviter_first_name || 'your inviter'} approves you, this request will be waiting for you. The family's address and care details are shared only after you accept.
                                </p>
                                <button
                                    type="button"
                                    onClick={join}
                                    style={{
                                        background: '#1E6B4E', color: '#fff', border: 'none',
                                        fontSize: 14, fontWeight: 700, padding: '13px 26px', borderRadius: 50,
                                        cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                        boxShadow: '0 6px 16px rgba(30, 107, 78, 0.28)',
                                    }}
                                >
                                    Join Opeari to accept
                                </button>
                                <p style={{ fontSize: 13, color: '#546E5C', margin: '14px 0 0' }}>
                                    Already a member?{' '}
                                    <Link to="/login" style={{ color: '#1E6B4E', fontWeight: 700 }}>Sign in</Link>
                                    {' '}— this request will be waiting in your requests.
                                </p>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
