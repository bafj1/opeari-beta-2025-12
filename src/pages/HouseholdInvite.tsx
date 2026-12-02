import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useViewer } from '../hooks/useViewer';
import { memberLabel } from '../lib/sitHelpers';
import {
    acceptHouseholdInvite,
    declineHouseholdInvite,
    fetchMyPendingHouseholdInvites,
    type HouseholdInvite,
} from '../lib/household';

// ── Household invitations ────────────────────────────────────────────
// Where the share email's "Review the Invitation" button lands
// (build #30). Someone who shared care with you also invited you
// into their household — one shared family record, so both parents
// see the same children, home details, and care. Joining happens
// ONLY here, on the invitee's own Accept tap; being invited never
// adds anyone on its own. "No thanks" declines quietly — the person
// who invited you is not notified, and per-request sharing keeps
// working exactly as before.

interface InviteRow {
    invite: HouseholdInvite;
    inviterName: string;
}

export default function HouseholdInvitePage() {
    const { viewer } = useViewer();
    const myId = viewer?.member?.id as string | undefined;
    const [rows, setRows] = useState<InviteRow[] | null>(null);
    const [busyId, setBusyId] = useState<string | null>(null);
    const [acceptedNames, setAcceptedNames] = useState<string[]>([]);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        if (!myId) return;
        const { invites } = await fetchMyPendingHouseholdInvites(myId);
        const out: InviteRow[] = [];
        for (const invite of invites) {
            const { data: inviter } = await supabase
                .from('members_preview')
                .select('first_name, last_initial')
                .eq('id', invite.invited_by)
                .maybeSingle();
            out.push({ invite, inviterName: inviter ? memberLabel(inviter) : 'A member' });
        }
        setRows(out);
    }, [myId]);

    useEffect(() => { load(); }, [load]);

    const accept = async (row: InviteRow) => {
        if (busyId) return;
        setBusyId(row.invite.id);
        setError(null);
        const { error: acceptError } = await acceptHouseholdInvite(row.invite.id);
        setBusyId(null);
        if (acceptError) {
            setError('That acceptance did not go through. Please try again.');
            return;
        }
        setAcceptedNames(prev => [...prev, row.invite.household_name || 'the household']);
        setRows(prev => (prev || []).filter(r => r.invite.id !== row.invite.id));
    };

    const decline = async (row: InviteRow) => {
        if (busyId) return;
        setBusyId(row.invite.id);
        setError(null);
        const { error: declineError } = await declineHouseholdInvite(row.invite.id);
        setBusyId(null);
        if (declineError) {
            setError('That did not go through. Please try again.');
            return;
        }
        setRows(prev => (prev || []).filter(r => r.invite.id !== row.invite.id));
    };

    return (
        <div style={{ maxWidth: 560, margin: '0 auto', padding: '28px 20px 48px', fontFamily: 'Inter, sans-serif' }}>
            <h1 style={{ fontSize: 24, fontWeight: 700, color: '#1E6B4E', margin: '0 0 8px', fontFamily: 'Comfortaa, sans-serif' }}>
                Household invitations
            </h1>
            <p style={{ fontSize: 15, color: '#546E5C', lineHeight: 1.6, margin: '0 0 20px' }}>
                A household on Opeari is one shared family record — home details kept in one place instead
                of two copies that drift apart, and the family's children and care on every shared booking.
            </p>

            {error && (
                <p role="alert" style={{ fontSize: 13.5, color: '#B3261E', background: '#FDECEA', borderRadius: 12, padding: '10px 14px', margin: '0 0 16px' }}>
                    {error}
                </p>
            )}

            {acceptedNames.map(name => (
                <div key={name} style={{ background: '#E9F6F0', border: '1px solid #8BD7C7', borderRadius: 16, padding: '16px 20px', marginBottom: 12 }}>
                    <p style={{ fontSize: 15, color: '#234434', lineHeight: 1.6, margin: 0 }}>
                        <strong>You joined {name}.</strong> You will see their children, home details, and
                        care on every booking they share with you — find your people any time in{' '}
                        <Link to="/connections" style={{ color: '#1E6B4E', fontWeight: 700 }}>My Village</Link>.
                    </p>
                </div>
            ))}

            {rows === null ? (
                <p style={{ fontSize: 14, color: '#546E5C' }}>Loading your invitations…</p>
            ) : rows.length === 0 && acceptedNames.length === 0 ? (
                <div style={{ background: '#fff', border: '1px solid #E8F5F0', borderRadius: 16, padding: '20px' }}>
                    <p style={{ fontSize: 15, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>
                        No household invitations right now. When someone who shares care with you invites you to
                        join their household, it will be waiting here.
                    </p>
                    <p style={{ margin: '14px 0 0' }}>
                        <Link to="/village" style={{ color: '#1E6B4E', fontWeight: 700, fontSize: 14 }}>Back to Home</Link>
                    </p>
                </div>
            ) : (
                rows.map(row => (
                    <div key={row.invite.id} style={{ background: '#fff', border: '1px solid #8BD7C7', borderRadius: 16, padding: '20px', marginBottom: 12, boxShadow: '0 4px 16px rgba(0, 0, 0, 0.06)' }}>
                        <p style={{ fontSize: 15.5, color: '#2F3E34', lineHeight: 1.6, margin: 0 }}>
                            <strong>{row.inviterName}</strong> invited you to join{' '}
                            <strong>{row.invite.household_name || 'their household'}</strong> on Opeari — one shared
                            family record for home details, and their children and care on every booking
                            shared with you.
                        </p>
                        <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
                            <button
                                type="button"
                                disabled={busyId === row.invite.id}
                                onClick={() => accept(row)}
                                style={{
                                    background: '#1E6B4E', color: '#fff', border: 'none',
                                    fontSize: 14, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                                    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                    opacity: busyId === row.invite.id ? 0.5 : 1,
                                }}
                            >
                                {busyId === row.invite.id ? 'Joining…' : 'Accept'}
                            </button>
                            <button
                                type="button"
                                disabled={busyId === row.invite.id}
                                onClick={() => decline(row)}
                                style={{
                                    background: '#fff', color: '#546E5C', border: '1.5px solid #E8DDD3',
                                    fontSize: 14, fontWeight: 700, padding: '11px 22px', borderRadius: 50,
                                    cursor: 'pointer', fontFamily: 'Comfortaa, sans-serif',
                                    opacity: busyId === row.invite.id ? 0.5 : 1,
                                }}
                            >
                                No thanks
                            </button>
                        </div>
                        <p style={{ fontSize: 12.5, color: '#546E5C', lineHeight: 1.55, margin: '12px 0 0' }}>
                            Declining changes nothing about the care already shared with you — you keep exactly
                            the access you were given for it.
                        </p>
                    </div>
                ))
            )}
        </div>
    );
}
