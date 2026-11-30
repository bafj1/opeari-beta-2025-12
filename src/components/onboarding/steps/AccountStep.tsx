import { Eye, EyeOff, Check } from 'lucide-react';
import type { OnboardingData } from '../OnboardingTypes';
import { StepHeader, Input } from '../components/WizardUI';

interface AccountStepProps {
    data: OnboardingData;
    updateData: (field: keyof OnboardingData, value: any) => void;
    passwordConfirm: string;
    setPasswordConfirm: (val: string) => void;
    showPassword: boolean;
    setShowPassword: (val: boolean) => void;
}

export default function AccountStep({ data, updateData, passwordConfirm, setPasswordConfirm, showPassword, setShowPassword }: AccountStepProps) {
    return (
        <div className="space-y-6 animate-fade-in">
            <StepHeader title="Save your spot in the village" subtitle="Create a password so you can return later." />

            <div className="relative">
                <Input
                    label="Password"
                    type={showPassword ? "text" : "password"}
                    value={data.password}
                    onChange={(v: any) => updateData('password', v)}
                    required
                    placeholder="At least 8 characters"
                    subtext="Password must be at least 8 characters."
                />
                <button onClick={() => setShowPassword(!showPassword)} className="absolute right-4 top-[34px] text-[#546E5C]">
                    {showPassword ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
            </div>

            <div className="relative">
                <Input
                    label="Confirm Password"
                    type="password"
                    value={passwordConfirm}
                    onChange={(v: any) => setPasswordConfirm(v)}
                    required
                    placeholder="••••••••"
                />
                {passwordConfirm && (
                    <div className={`absolute right-0 top-0 flex items-center text-sm font-bold animate-fade-in ${passwordConfirm === data.password ? 'text-opeari-green' : 'text-red-500'}`}>
                        {passwordConfirm === data.password ? (
                            <><Check size={16} className="mr-1" /> Match</>
                        ) : (
                            "Passwords do not match"
                        )}
                    </div>
                )}
            </div>

            <div className="bg-[#e8f5f0] text-[#1e6b4e] border-l-4 border-opeari-mint p-4 rounded-lg text-sm">
                <p>You'll use your email and this password to sign in and access your village.</p>
            </div>

            <p className="text-center text-[0.8rem] text-[#527a6a]">
                By creating your account, you agree to our{' '}
                <a href="/terms" target="_blank" rel="noreferrer" className="font-bold text-[#1e6b4e] underline">Terms</a>
                {' '}and{' '}
                <a href="/privacy" target="_blank" rel="noreferrer" className="font-bold text-[#1e6b4e] underline">Privacy Policy</a>.
            </p>
        </div>
    );
}
