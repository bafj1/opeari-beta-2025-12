import { useEffect, useRef, useState } from 'react';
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
    const [copiedMsg, setCopiedMsg] = useState(false);
    // Walkthrough build: the pre-written message sits behind a
    // "See the message" toggle — at phone width the auto-grown box
    // rendered very narrow and tall (the nit Breada flagged on My
    // Village), and the link is what most people copy. The hook
    // lives up here with the others, before the gate (build #52).
    const [messageOpen, setMessageOpen] = useState(false);
    // The share message is a starting draft, not fixed text — the
    // member can edit it before copying (build #33). Per-send only;
    // nothing is saved.
    const [editedMessage, setEditedMessage] = useState<string | null>(null);
    // Build #49: the message box grows to fit the whole draft — a
    // fixed row count clipped the end of the message ("…join my
    // village" cut off) at phone widths.
    const messageRef = useRef<HTMLTextAreaElement | null>(null);

    // Build #52 (hotfix): every hook in this component must run
    // unconditionally, BEFORE the gate below. The viewer resolves
    // asynchronously — member is null on the first render and arrives
    // a beat later — so a hook placed after the early returns changes
    // the hook count between renders, React throws "Rendered more
    // hooks than during the previous render", and the route error
    // boundary traps every signed-in page (build #49's auto-grow
    // effect shipped below the returns and did exactly that). The
    // gate-dependent values are therefore computed here with
    // member-safe fallbacks; the effect no-ops while the textarea is
    // not rendered (its ref stays null behind the gate).
    const member = viewer?.member;
    const code = member ? member.referral_code || member.id.slice(0, 8) : null;
    // Build #6: the link lands on the WAITLIST with the referral
    // attached — the gate (Build #1) opens every account, and a
    // referred request sits at the top of Breada's review list.
    // (It used to land on /invite, the pre-gate self-signup page.)
    const inviteLink = code ? `https://opeari.com/waitlist?ref=${code}` : '';

    // Role-aware share text (round 3): parents invite families into
    // their village; caregivers invite peers to find work.
    const isCaregiver = member?.role === 'caregiver' || member?.role === 'both';
    const shareMessage = isCaregiver
        ? 'I find childcare work through Opeari. You should too.'
        : "I'm using Opeari to find and manage childcare — join my village.";

    const messageText = editedMessage ?? `${shareMessage} ${inviteLink}`;

    // Auto-grow (build #49): size the box to its content on every
    // change, so the entire message is always visible — no inner
    // scrolling, no clipped last line. The walkthrough toggle joins
    // the deps: opening the message mounts the box, and it must be
    // sized on that first render too.
    useEffect(() => {
        const el = messageRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight}px`;
    }, [messageText, messageOpen]);

    if (!user || !member || member.id !== user.id) return null;
    if (!code) return null;

    const copyText = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            const input = document.createElement('input');
            input.value = text;
            document.body.appendChild(input);
            input.select();
            document.execCommand('copy');
            document.body.removeChild(input);
        }
    };

    const handleCopy = async () => {
        await copyText(inviteLink);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const handleCopyMessage = async () => {
        await copyText(messageText);
        setCopiedMsg(true);
        setTimeout(() => setCopiedMsg(false), 2000);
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
            <button
                type="button"
                onClick={() => setMessageOpen(open => !open)}
                aria-expanded={messageOpen}
                className="mt-3 text-[12.5px] font-bold text-[#1e6b4e] underline decoration-[#8bd7c7] underline-offset-4 hover:text-[#155a3e] focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] rounded"
                style={{ fontFamily: 'Comfortaa, sans-serif' }}
            >
                {messageOpen ? 'Hide the message' : 'See the message'}
            </button>
            {messageOpen && (
                <div className="bg-[#f0faf4] border border-[#8bd7c7]/20 rounded-lg px-3 py-2.5 mt-3 flex items-start gap-2">
                    <textarea
                        ref={messageRef}
                        value={messageText}
                        onChange={(e) => setEditedMessage(e.target.value)}
                        rows={3}
                        aria-label="Message to send with your invite link"
                        className="flex-1 min-w-0 text-[14.5px] text-[#2F3E34] leading-relaxed bg-transparent border-none resize-none overflow-hidden focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] rounded-md p-1"
                    />
                    <button
                        type="button"
                        onClick={handleCopyMessage}
                        className="shrink-0 px-3 py-1.5 rounded-full bg-white border border-[#8bd7c7] text-[#1e6b4e] text-[11px] font-bold hover:bg-[#e8f5f0] transition-colors flex items-center gap-1.5 focus:outline-none focus:ring-2 focus:ring-[#1e6b4e] focus:ring-offset-1"
                        style={{ fontFamily: 'Comfortaa, sans-serif' }}
                    >
                        {copiedMsg ? (<><Check className="w-3 h-3" /> Copied</>) : (<><Copy className="w-3 h-3" /> Copy message</>)}
                    </button>
                </div>
            )}
        </div>
    );
}
