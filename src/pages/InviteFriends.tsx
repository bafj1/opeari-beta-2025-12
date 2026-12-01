import { useState, useEffect } from 'react';
import { Copy, Check, Mail, MessageCircle, Share2, Users, Heart } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { HOME_PAGE_BACKGROUND, KEEPSAKE_CARD_CLASS } from '../components/Dashboard/homeChrome';
import { supabase } from '../lib/supabase';
import { ReferCaregiverModal } from '../components/Dashboard/NorthStar/ReferCaregiverModal';

interface MyReferral {
  display_name: string | null;
  contact: string | null;
  kind: string;
  state: string;
  created_at: string;
}

const REFERRAL_STATE_LABELS: Record<string, string> = {
  invited: 'Invited',
  waiting: 'Waiting for review',
  approved: 'Approved',
  not_approved: 'Not approved',
};

export default function InviteFriends() {
  const { user } = useAuth();
  const [referralCode, setReferralCode] = useState('');
  const [copied, setCopied] = useState(false);
  const [firstName, setFirstName] = useState('');
  const [showReferModal, setShowReferModal] = useState(false);
  // Build #6: the referrer's ledger — null until loaded (and it
  // stays null if the read fails, so the card simply doesn't
  // render rather than showing invented states).
  const [myReferrals, setMyReferrals] = useState<MyReferral[] | null>(null);

  useEffect(() => {
    if (!user) return;
    async function loadReferral() {
      const { data } = await supabase
        .from('members')
        .select('first_name, referral_code')
        .eq('id', user!.id)
        .single();
      if (data) {
        setReferralCode(data.referral_code || user!.id.slice(0, 8));
        setFirstName(data.first_name || '');
      }
    }
    loadReferral();
  }, [user]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    (async () => {
      const { data, error } = await supabase.rpc('get_my_referrals');
      if (active && !error && Array.isArray(data)) {
        setMyReferrals(data as MyReferral[]);
      }
    })();
    return () => { active = false; };
  }, [user, showReferModal]);

  // Build #6: the link lands on the waitlist with the referral
  // attached — referred requests sit at the top of Breada's
  // review list, and her approval is what opens the account.
  const inviteLink = `https://opeari.com/waitlist?ref=${referralCode}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const input = document.createElement('input');
      input.value = inviteLink;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleEmail = () => {
    const subject = encodeURIComponent(`${firstName} invited you to join Opeari`);
    const body = encodeURIComponent(
      `Hi!\n\n${firstName} thinks you'd love Opeari — a trusted community for finding childcare and connecting with families in your neighborhood.\n\nJoin here: ${inviteLink}\n\nSee you in the village!`
    );
    window.location.href = `mailto:?subject=${subject}&body=${body}`;
  };

  const handleText = () => {
    const body = encodeURIComponent(
      `Hey! I've been using Opeari to find trusted childcare in my neighborhood. You should check it out: ${inviteLink}`
    );
    window.location.href = `sms:?body=${body}`;
  };

  const handleWhatsApp = () => {
    const text = encodeURIComponent(
      `Hey! I've been using Opeari to find trusted childcare in my neighborhood. You should check it out: ${inviteLink}`
    );
    window.open(`https://wa.me/?text=${text}`, '_blank');
  };

  return (
    <div className="min-h-screen" style={{ fontFamily: 'Comfortaa, sans-serif', background: HOME_PAGE_BACKGROUND }}>
      <div className="max-w-lg mx-auto px-4 py-8">

        {/* Page Header */}
        <div className="text-center mb-8">
          <div className="w-16 h-16 rounded-full bg-[#FDEFE3] border border-[#F8C3B3] flex items-center justify-center mx-auto mb-4">
            <Users className="w-8 h-8 text-[#1e6b4e]" />
          </div>
          <h1 className="text-2xl font-bold text-[#1e6b4e] mb-2">Grow Your Village</h1>
          <p className="text-sm text-[#546E5C]">
            Your link attaches your name to their request — referred requests sit at the top of Breada&rsquo;s review list, and every account still opens with her approval.
          </p>
        </div>

        {/* Invite Link Card */}
        <div className={`${KEEPSAKE_CARD_CLASS} p-6 mb-6`}>
          <h3 className="text-base font-bold text-[#1e6b4e] mb-4">Your Invite Link</h3>

          {/* Referral code */}
          <div className="flex items-center justify-between p-3 bg-[#e8f5f0] rounded-xl border border-[#8bd7c7]/40 mb-4">
            <code className="text-sm font-semibold text-[#1e6b4e] tracking-wide">
              {referralCode || '...'}
            </code>
            <button
              onClick={handleCopy}
              className="px-4 py-1.5 rounded-full bg-[#1e6b4e] text-white text-xs font-semibold hover:bg-[#174f3a] transition-colors flex items-center gap-1.5"
            >
              {copied ? (
                <><Check className="w-3.5 h-3.5" /> Copied</>
              ) : (
                <><Copy className="w-3.5 h-3.5" /> Copy Link</>
              )}
            </button>
          </div>

          {/* Full link display */}
          <p className="text-xs text-[#546E5C] bg-[#e8f5f0] px-3 py-2 rounded-lg break-all mb-4 border border-[#8bd7c7]/30">
            {inviteLink}
          </p>

          {/* Share buttons */}
          <p className="text-xs font-semibold text-[#546E5C] uppercase tracking-wide mb-3">Share via</p>
          <div className="grid grid-cols-3 gap-3">
            <button
              onClick={handleText}
              className="flex flex-col items-center gap-2 p-3 rounded-xl border border-[#8bd7c7] hover:bg-[#e8f5f0] transition-colors"
            >
              <MessageCircle className="w-5 h-5 text-[#1e6b4e]" />
              <span className="text-xs font-medium text-[#546E5C]">Text</span>
            </button>
            <button
              onClick={handleEmail}
              className="flex flex-col items-center gap-2 p-3 rounded-xl border border-[#8bd7c7] hover:bg-[#e8f5f0] transition-colors"
            >
              <Mail className="w-5 h-5 text-[#1e6b4e]" />
              <span className="text-xs font-medium text-[#546E5C]">Email</span>
            </button>
            <button
              onClick={handleWhatsApp}
              className="flex flex-col items-center gap-2 p-3 rounded-xl border border-[#8bd7c7] hover:bg-[#e8f5f0] transition-colors"
            >
              <Share2 className="w-5 h-5 text-[#1e6b4e]" />
              <span className="text-xs font-medium text-[#546E5C]">WhatsApp</span>
            </button>
          </div>
        </div>

        {/* Refer a sitter (Build #6): the caregiver referral flow
            lives here too — this page is the one referral hub.
            The modal saves the referral + endorsement under the
            sitter's email and drafts a message carrying the
            member's own waitlist link. */}
        <div className={`${KEEPSAKE_CARD_CLASS} p-6 mb-6`}>
          <h3 className="text-base font-bold text-[#1e6b4e] mb-2">Know a great sitter?</h3>
          <p className="text-sm text-[#546E5C] mb-4">
            Refer her, and your endorsement is saved under her email for when she joins. Referred sitters sit at the top of the review list too.
          </p>
          <button
            onClick={() => setShowReferModal(true)}
            className="px-5 py-2.5 rounded-full bg-[#1e6b4e] text-white text-sm font-semibold hover:bg-[#174f3a] transition-colors inline-flex items-center gap-2"
          >
            <Heart className="w-4 h-4" /> Refer a sitter
          </button>
        </div>

        {/* Your referrals (Build #6): honest states, read off the
            waitlist rows themselves — invited means the referral
            is saved and they haven't joined the waitlist yet. */}
        {myReferrals !== null && (
          <div className={`${KEEPSAKE_CARD_CLASS} p-6 mb-6`}>
            <h3 className="text-base font-bold text-[#1e6b4e] mb-3">Your referrals</h3>
            {myReferrals.length === 0 ? (
              <p className="text-sm text-[#546E5C]">
                No referrals yet. When someone joins through you, they&rsquo;ll show up here.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {myReferrals.map((r, i) => (
                  <li key={i} className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-[#2F3E34] font-medium truncate">
                      {r.display_name || r.contact || 'A neighbor'}
                      <span className="text-[#546E5C] font-normal"> · {r.kind === 'caregiver' ? 'Sitter' : 'Family'}</span>
                    </span>
                    <span className={`shrink-0 px-2.5 py-1 rounded-full text-xs font-bold ${
                      r.state === 'approved'
                        ? 'bg-[#d8f5e5] text-[#1e6b4e]'
                        : r.state === 'not_approved'
                          ? 'bg-[#FDECEA] text-[#B3261E]'
                          : 'bg-[#F8C3B3]/40 text-[#1e6b4e]'
                    }`}>
                      {REFERRAL_STATE_LABELS[r.state] || r.state}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Tips */}
        <div className={`${KEEPSAKE_CARD_CLASS} p-6`}>
          <h3 className="text-base font-bold text-[#1e6b4e] mb-3">Who to invite</h3>
          <ul className="space-y-2.5">
            <li className="flex items-start gap-2 text-sm text-[#546E5C]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#8bd7c7] mt-1.5 flex-shrink-0" />
              Parents in your neighborhood
            </li>
            <li className="flex items-start gap-2 text-sm text-[#546E5C]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#8bd7c7] mt-1.5 flex-shrink-0" />
              Families with kids similar ages to yours
            </li>
            <li className="flex items-start gap-2 text-sm text-[#546E5C]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#8bd7c7] mt-1.5 flex-shrink-0" />
              Friends looking for nanny shares or backup care
            </li>
            <li className="flex items-start gap-2 text-sm text-[#546E5C]">
              <span className="w-1.5 h-1.5 rounded-full bg-[#8bd7c7] mt-1.5 flex-shrink-0" />
              Trusted caregivers you'd recommend
            </li>
          </ul>
        </div>

        {user && (
          <ReferCaregiverModal
            isOpen={showReferModal}
            onClose={() => setShowReferModal(false)}
            userId={user.id}
          />
        )}

      </div>
    </div>
  );
}