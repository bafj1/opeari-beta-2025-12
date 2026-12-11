import { type ReactNode, useEffect, useRef } from 'react';
import { STEPS } from './OnboardingTypes';
import { useLang } from '../../lib/i18n';

interface OnboardingLayoutProps {
    children: ReactNode;
    step: number;
    total?: number;
    intent?: 'family' | 'caregiver' | null;
}

export default function OnboardingLayout({ children, step, intent, total = 3 }: OnboardingLayoutProps) {
    const currentStepConfig = STEPS.find(s => s.id === step) || STEPS[0];
    const scrollRef = useRef<HTMLDivElement>(null);

    // Auto-scroll to top when step changes
    // Auto-scroll and focus when step changes
    useEffect(() => {
        if (scrollRef.current) {
            scrollRef.current.scrollTo({ top: 0, behavior: 'instant' });
        }

        // Focus management: Move focus to the new step's title for SR announcement
        requestAnimationFrame(() => {
            const stepTitle = document.getElementById('onboarding-step-title');
            if (stepTitle) {
                stepTitle.focus();
            } else {
                // Fallback: focus container if title missing (less ideal but safe)
                scrollRef.current?.focus();
            }
        });
    }, [step]);

    void intent;
    const lang = useLang();
    const displayText = lang === 'es' ? currentStepConfig.textEs : currentStepConfig.text;

    return (
        <div className="min-h-screen bg-opeari-bg flex items-center justify-center p-0 md:p-6" style={{ fontFamily: "'Comfortaa', sans-serif" }}>

            <div className="w-full max-w-6xl md:h-[min(800px,90vh)] bg-white md:rounded-3xl md:border md:border-[#8BD7C7] md:shadow-[0_25px_50px_-12px_rgba(30,107,78,0.25)] overflow-hidden flex flex-col md:flex-row min-h-screen md:min-h-0">

                {/* LEFT PANEL */}
                <div className="hidden md:flex md:w-[40%] bg-opeari-bg flex-col items-center justify-center p-8 text-center relative transition-all duration-500 border-none">

                    <div className={`mb-6 transition-all duration-500 ${step === 0 || step === 2 ? 'w-80 h-80' : 'w-72 h-72'}`}>
                        <img
                            key={`img-${step}`}
                            src={currentStepConfig.img}
                            alt={`Step ${step}`}
                            className="w-full h-full object-contain animate-fade-in opacity-100"
                        />
                    </div>
                    <p key={`txt-${step}`} className="text-xl text-[#1e6b4e] font-medium leading-relaxed animate-fade-in whitespace-pre-line">
                        {displayText}
                    </p>
                </div>

                {/* RIGHT PANEL */}
                <div className="w-full md:w-[60%] flex flex-col h-full bg-white relative">
                    {/* Progress Bar */}
                    <div className="h-1 w-full">
                        <div
                            className="h-full bg-opeari-green transition-all duration-500"
                            style={{ width: `${((step + 1) / total) * 100}%` }}
                        />
                    </div>

                    {/* Mobile top padding clears the fixed, transparent
                        onboarding header (wordmark + Sign out, ~76px).
                        pt-8 let the step heading slide underneath it —
                        the wordmark struck through "What brings you to
                        Opeari?" at 360/412px (visual audit 2026-11-30).
                        On md+ the card is centered inside page padding,
                        so md:p-12 keeps the original inset. */}
                    <div ref={scrollRef} className="flex-1 overflow-y-auto p-6 pt-24 md:p-12 focus:outline-none" tabIndex={-1}>
                        <div className="max-w-xl mx-auto space-y-8 min-h-[50vh]">
                            {/* Mobile Step 1 Illustration - Only show on relevant steps if needed, or keeping generic for now */}
                            {step === 1 && (
                                <div className="md:hidden flex justify-center mb-4">
                                    <img src="/opeari-welcome-green.webp" alt="Welcome" className="w-32 h-32 object-contain" />
                                </div>
                            )}

                            {children}
                        </div>
                    </div>
                </div>

            </div>


            <style>{`
                .animate-fade-in { animation: fadeIn 0.4s ease-out; }
                @keyframes fadeIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
            `}</style>
        </div>
    );
}
