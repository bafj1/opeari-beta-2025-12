import { ChevronDown, Check } from 'lucide-react';
import type { OnboardingData } from '../OnboardingTypes';
import { StepHeader, Input } from '../components/WizardUI';

interface FamilyStepProps {
    data: OnboardingData;
    updateData: (field: keyof OnboardingData, value: any) => void;
}

const CURRENT_YEAR = new Date().getFullYear();
const BIRTH_YEARS = Array.from({ length: 18 }, (_, i) => (CURRENT_YEAR - i).toString());

const EXPECTING_TIMING_OPTIONS = [
    'Within the next few months',
    'Later this year',
    'Early next year',
    'Just found out!'
];

export default function FamilyStep({ data, updateData }: FamilyStepProps) {
    return (
        <div className="space-y-4 animate-fade-in">
            <StepHeader title="Tell us about your family" subtitle="This helps us match you with families whose kids would actually play well together." />

            {data.kids.map((kid, idx) => (
                <div key={kid.id} className="p-4 bg-white border border-[#8BD7C7] rounded-xl relative shadow-sm">
                    <button
                        onClick={() => {
                            const updatedKids = [...data.kids];
                            updatedKids.splice(idx, 1);
                            updateData('kids', updatedKids);
                        }}
                        className="absolute top-3 right-3 text-[#546E5C] hover:text-red-500 flex items-center justify-center w-6 h-6 rounded-full hover:bg-red-50 transition-colors"
                        aria-label={`Remove child ${idx + 1}`}
                    >
                        {/* Replaced unicode X with SVG for accessiblity/style */}
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                    </button>
                    <h4 className="font-bold text-opeari-heading mb-3 uppercase tracking-wide text-xs">Child {idx + 1}</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Input
                            id={`kid-name-${kid.id}`}
                            label="First Name"
                            value={kid.firstName}
                            onChange={(v: any) => {
                                const updatedKids = [...data.kids];
                                updatedKids[idx].firstName = v;
                                updateData('kids', updatedKids);
                            }}
                        />
                        <div>
                            <label htmlFor={`kid-birthYear-${kid.id}`} className="block text-xs font-bold text-opeari-heading uppercase tracking-wide mb-1.5">Year Born</label>
                            <div className="relative">
                                <select
                                    id={`kid-birthYear-${kid.id}`}
                                    value={kid.birthYear}
                                    onChange={e => {
                                        const updatedKids = [...data.kids];
                                        updatedKids[idx].birthYear = e.target.value;
                                        updateData('kids', updatedKids);
                                    }}
                                    className="w-full px-4 py-3 border border-[#8BD7C7]/60 rounded-xl bg-white appearance-none focus:ring-2 focus:ring-opeari-green focus:outline-none"
                                >
                                    <option value="" disabled>Select</option>
                                    {BIRTH_YEARS.map(y => <option key={y} value={y}>{y}</option>)}
                                </select>
                                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-[#546E5C] pointer-events-none" size={16} aria-hidden="true" />
                            </div>
                        </div>
                    </div>
                </div>
            ))}

            {/* Add Child Button */}
            <button
                onClick={() => updateData('kids', [...data.kids, { id: crypto.randomUUID(), firstName: '', nickname: '', birthYear: '' }])}
                className="w-full py-3 border-2 border-dashed border-opeari-mint text-[#1e6b4e] font-bold rounded-xl hover:bg-[#e8f5f0] hover:border-[#1e6b4e] transition-all"
            >
                + Add Child
            </button>

            {/* Expecting */}
            <div className="mt-2 pt-6 border-t border-[#E8F5F0]">
                <label className={`flex items-center gap-3 p-4 rounded-xl border-2 cursor-pointer transition-all ${data.expecting ? 'border-[#1e6b4e] bg-[#f0faf4]' : 'border-[#8BD7C7]'}`}>
                    <input type="checkbox" checked={data.expecting} onChange={e => updateData('expecting', e.target.checked)} className="sr-only" />
                    <div className={`w-5 h-5 rounded border-2 flex items-center justify-center ${data.expecting ? 'bg-[#1e6b4e] border-[#1e6b4e]' : 'bg-white border-[#8BD7C7]'}`}>
                        {data.expecting && <Check size={14} className="text-white" />}
                    </div>
                    <div>
                        <p className="font-semibold text-opeari-heading">We're expecting</p>
                        <p className="text-sm text-[#546E5C]">This helps us match you with families at similar stages</p>
                        <p className="text-xs text-[#1e6b4e] mt-0.5">We'll include you in future matching once baby arrives</p>
                    </div>
                </label>
                {data.expecting && (
                    <div className="mt-3 animate-fade-in">
                        <label htmlFor="expecting-timing" className="block text-xs font-bold text-opeari-heading uppercase tracking-wide mb-1.5">When is baby arriving?</label>
                        <p className="text-xs text-[#546E5C] mb-2">This helps us plan for future nanny shares or playgroups matching your timeline.</p>
                        <div className="relative">
                            <select
                                id="expecting-timing"
                                value={data.expectingTiming || ''}
                                onChange={e => updateData('expectingTiming', e.target.value)}
                                className="w-full px-4 py-3 border border-[#1e6b4e] rounded-xl bg-white appearance-none text-sm focus:ring-2 focus:ring-opeari-green focus:outline-none text-opeari-heading font-medium"
                            >
                                <option value="" disabled>Select one...</option>
                                {EXPECTING_TIMING_OPTIONS.map(d => <option key={d} value={d}>{d}</option>)}
                            </select>
                            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-[#546E5C] pointer-events-none" size={16} aria-hidden="true" />
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
