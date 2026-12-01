import { User, HandHeart } from 'lucide-react';
import type { OnboardingData } from '../OnboardingTypes';
import { StepHeader } from '../components/WizardUI';

interface IntentStepProps {
    data: OnboardingData;
    updateData: (field: keyof OnboardingData, value: any) => void;
    // Removed local state props, now accessing data directly
    hostingInterest?: boolean; // Kept for backwards compatibility if needed, but primary is data
    setHostingInterest?: (val: boolean) => void;
}

export default function IntentStep({ data, updateData }: IntentStepProps) {
    return (
        <div className="space-y-6 animate-fade-in">
            <StepHeader title="What brings you to Opeari?" subtitle="Select what fits you best" />

            {/* Selected fill is the tally wash (#e8f5f0) — the same
                selected state as WizardUI's SelectionCard and the
                app's tally chips. The old solid-mint fill (#8bd7c7)
                was wall-to-wall bolder than every other selected
                state in the app (visual audit 2026-11-30). The
                deep-green border + filled icon disc keep the choice
                unmistakable. */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div
                    onClick={() => updateData('intent', 'family')}
                    className={`p-4 rounded-xl border-2 cursor-pointer transition-all flex flex-col items-start gap-3 ${data.intent === 'family' ? 'border-[#1e6b4e] bg-[#e8f5f0]' : 'border-[#8BD7C7] bg-white hover:border-opeari-mint'}`}
                >
                    <div className={`p-3 rounded-full flex items-center justify-center ${data.intent === 'family' ? 'bg-[#1e6b4e] text-white' : 'bg-[#F8C3B3]/40 text-[#1e6b4e]'}`}>
                        <User size={24} />
                    </div>
                    <div>
                        <h3 className="font-bold text-opeari-heading">I'm exploring care options</h3>
                        <p className="text-xs text-[#546E5C] mt-1">Find shared nannies, flexible support, and trusted care</p>
                    </div>
                </div>

                <div
                    onClick={() => updateData('intent', 'caregiver')}
                    className={`p-4 rounded-xl border-2 cursor-pointer transition-all flex flex-col items-start gap-3 ${data.intent === 'caregiver' ? 'border-[#1e6b4e] bg-[#e8f5f0]' : 'border-[#8BD7C7] bg-white hover:border-opeari-mint'}`}
                >
                    <div className={`p-3 rounded-full flex items-center justify-center ${data.intent === 'caregiver' ? 'bg-[#1e6b4e] text-white' : 'bg-[#F8C3B3]/40 text-[#1e6b4e]'}`}>
                        <HandHeart size={24} /> {/* Verified: HandHeart icon */}
                    </div>
                    <div>
                        <h3 className="font-bold text-opeari-heading">I provide childcare</h3>
                        <p className="text-xs text-[#546E5C] mt-1">Connect with families seeking care</p>
                    </div>
                </div>
            </div>

            {data.intent === 'family' && (
                <div className="animate-fade-in pt-2">
                    <label className="flex items-center gap-3 p-3 rounded-lg bg-[#e8f5f0] cursor-pointer hover:bg-[#d8f5e5] transition-colors select-none">
                        <div className="relative">
                            <input
                                type="checkbox"
                                checked={data.hostingInterest}
                                onChange={(e) => updateData('hostingInterest', e.target.checked)}
                                className="sr-only peer"
                            />
                            <div
                                className={`w-5 h-5 rounded border-2 flex items-center justify-center transition-all bg-white border-[#1e6b4e] peer-checked:bg-[#1e6b4e] peer-checked:border-[#1e6b4e] peer-focus:ring-2 peer-focus:ring-[#8bd7c7] peer-focus:ring-offset-1`}
                            >
                                {data.hostingInterest && (
                                    <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                    </svg>
                                )}
                            </div>
                        </div>
                        <div className="flex flex-col">
                            <span className="text-sm font-bold text-opeari-heading">I can host care at my home</span>
                            <span className="text-xs text-[#1e6b4e]/60 font-medium">Optional — helps us understand what setups might work</span>
                        </div>
                    </label>
                </div>
            )}
        </div>
    );
}
