import { useState } from 'react';
import { Copy, Check } from 'lucide-react';
import { useViewer } from '../../hooks/useViewer';
import { useAuth } from '../../context/AuthContext';

// "Invite someone you trust" — the member's own referral link with a
// copy button. Opeari is invite-only: this link is how anyone joins,
// and it carries the member's referral code (the same construction
// InviteFriends uses).
//
// HARD GATE: this renders only for the signed-in member themselves —
// the live auth user must exist AND the loaded member must be that
// user's own row. A signed-out visitor (or a stale viewer left over
// from a previous session) must never see anyone's code or the
// "your referral" claim.
export default function InvitePrompt({ compact = false }: { compact?: boolean }) {
    const { user } = useAuth();
    const { viewer } = useViewer();
    const [copied, setCopied] = useState(false);

    const member = viewer?.member;
    if (!user || !member || member.id !== user.id) return null;
    const code = member.referral_code || member.id.slice(0, 8);
    if (!code) return null;

    const inviteLink = `https://opeari.com/invite?code=${code}`;

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(inviteLink);
        } catch {
            const input = document.createElement('input');
            input.value = inviteLink;
            document.body.appendChild(input);
            input.select();
            document.execCommand('copy');
            document.body.removeChild(input);
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <div
            className="bg-white rounded-[20px] border border-[#8bd7c7]/50 shadow-sm"
            style={{ padding: compact ? 16 : 20, fontFamily: 'Inter, sans-serif' }}
        >
            <h3 className="text-sm font-bold text-[#1e6b4e] m-0" style={{ fontFamily: 'Comfortaa, sans-serif' }}>
                Invite someone you trust
            </h3>
            <p className="text-[13px] text-[#546E5C] leading-relaxed" style={{ margin: '6px 0 12px' }}>
                Opeari is invite-only — everyone here was invited by someone who knows them. Your link carries your referral.
            </p>
            <div className="flex items-center gap-2">
                <span className="flex-1 min-w-0 text-xs text-[#1e6b4e] bg-[#f0faf4] px-3 py-2 rounded-lg truncate border border-[#8bd7c7]/20">
                    {inviteLink}
                </span>
                <button
                    type="button"
                    onClick={handleCopy}
                    className="shrink-0 px-4 py-2 rounded-full bg-[#1e6b4e] text-white text-xs font-bold hover:bg-[#155a3e] transition-colors flex items-center gap-1.5 focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1"
                    style={{ fontFamily: 'Comfortaa, sans-serif' }}
                >
                    {copied ? (<><Check className="w-3.5 h-3.5" /> Copied</>) : (<><Copy className="w-3.5 h-3.5" /> Copy link</>)}
                </button>
            </div>
        </div>
    );
}
