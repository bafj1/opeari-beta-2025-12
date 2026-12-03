import type { OnboardingData } from '../OnboardingTypes';
import { StepHeader } from '../components/WizardUI';

interface CaregiverAvailabilityStepProps {
    data: OnboardingData;
    updateData: (field: keyof OnboardingData, value: any) => void;
}

const AVAILABILITY_TYPES = [
    { id: 'full_time', label: 'Full Time', desc: '30+ hours/week' },
    { id: 'part_time', label: 'Part Time', desc: 'Regular weekly hours' },
    { id: 'occasional', label: 'Babysitting', desc: 'Date nights & weekends' },
    { id: 'flexible', label: 'Flexible', desc: 'Open to discussion' }
];

export default function CaregiverAvailabilityStep({ data, updateData }: CaregiverAvailabilityStepProps) {
    return (
        <div className="space-y-6 animate-fade-in">
            <StepHeader
                title="Your Availability"
                subtitle="When are you looking to work?"
            />

            {/* Availability Type */}
            <div className="space-y-4">
                <label className="text-sm font-semibold text-[#17573F]">General Availability <span className="text-[#B3261E]">*</span></label>
                <div className="grid grid-cols-1 gap-3">
                    {AVAILABILITY_TYPES.map(type => (
                        <button
                            key={type.id}
                            onClick={() => updateData('availabilityType', type.id)}
                            className={`p-4 rounded-xl border text-left transition-all ${data.availabilityType === type.id
                                ? 'border-[#1e6b4e] bg-[#f0faf4] ring-1 ring-[#1e6b4e]'
                                : 'border-[#8BD7C7] hover:border-[#8BD7C7] bg-white hover:bg-[#e8f5f0]'
                                }`}
                        >
                            <div className="font-semibold text-[#1E6B4E]">{type.label}</div>
                            <div className="text-sm text-[#546E5C]">{type.desc}</div>
                        </button>
                    ))}
                </div>
            </div>

            {/* Schedule Notes */}
            <div className="space-y-3">
                <label className="text-sm font-semibold text-[#17573F]">Schedule Details or Notes</label>
                <textarea
                    value={data.scheduleNotes}
                    onChange={(e) => updateData('scheduleNotes', e.target.value)}
                    className="w-full p-3 border border-[#8BD7C7] rounded-xl focus:ring-2 focus:ring-opeari-green focus:border-transparent min-h-[80px]"
                    placeholder="e.g. I'm available Mon/Wed/Fri mornings, but have classes on Tuesdays..."
                />
            </div>
        </div>
    );
}
