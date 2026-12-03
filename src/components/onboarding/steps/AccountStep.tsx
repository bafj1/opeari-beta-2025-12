import { Check } from 'lucide-react';
import { Link } from 'react-router-dom';
import { StepHeader } from '../components/WizardUI';
import { useAuth } from '../../../context/AuthContext';

// ── Final onboarding step: your sign-in (Batch 4, UX-02) ────────
// This step used to SET the member's password — an 8-character
// minimum and a raw updateUser that bypassed every rule the
// password-security build put on the one change-password door
// (12+ characters, breach corpus, last-5 reuse, history). It was
// also a duplicate: every new account is born on a temporary
// password, so the member had already set a real one at the
// forced-change gate before ever reaching onboarding.
//
// Now the step sets nothing. A password is set in exactly two
// places — the gate and Settings — both through the same door.
// What remains here is the truth about how sign-in works, and the
// terms agreement that has always closed this step.
export default function AccountStep() {
    const { hadTempPassword } = useAuth();
    return (
        <div className="space-y-6 animate-fade-in">
            <StepHeader title="Save your spot in the village" subtitle="How you'll sign in from here on." />

            <div className="bg-[#e8f5f0] text-[#1e6b4e] border-l-4 border-opeari-mint p-4 rounded-lg text-sm space-y-2">
                <p className="flex items-start gap-2">
                    <Check size={16} className="mt-0.5 shrink-0" />
                    <span>
                        {hadTempPassword
                            ? 'Your password is already set — you chose it when you first signed in, and the temporary one from your welcome email no longer works.'
                            : 'You sign in with your email and your password — the one from your welcome email, or the one you set most recently.'}
                    </span>
                </p>
                <p>You'll use your email and password to sign in and access your village. You can change your password any time in Settings.</p>
            </div>

            {/* SS-04: in-tab Links, not target="_blank" — a member
                caught by the consent gate mid-onboarding (NULL-stamp
                race) must be able to actually READ these: the legal
                routes are gate-exempt and carry the way back. */}
            <p className="text-center text-[0.8rem] text-[#527a6a]">
                By creating your account, you agree to our{' '}
                <Link to="/terms" className="font-bold text-[#1e6b4e] underline">Terms</Link>
                {' '}and{' '}
                <Link to="/privacy" className="font-bold text-[#1e6b4e] underline">Privacy Policy</Link>.
            </p>
        </div>
    );
}
