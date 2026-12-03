import type { ReactNode } from 'react';
import { Check } from 'lucide-react';

export const StepHeader = ({ title, subtitle }: { title: string, subtitle: ReactNode }) => (
    <div className="animate-fade-in">
        <h2
            id="onboarding-step-title"
            tabIndex={-1}
            className="text-2xl md:text-3xl font-bold text-opeari-heading mb-2 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1e6b4e] rounded-sm"
        >
            {title}
        </h2>
        <div className="text-[#546E5C]">{subtitle}</div>
    </div>
);

export const Input = ({ label, value, onChange, onBlur, type = 'text', required, placeholder, subtext, maxLength }: any) => (
    <div className="w-full">
        <label className="block text-xs font-bold text-opeari-heading uppercase tracking-wide mb-1.5">
            {label} {required && <span className="text-[#B3261E]">*</span>}
        </label>
        <input
            type={type}
            value={value}
            onChange={e => onChange(e.target.value)}
            onBlur={onBlur} // Added onBlur
            className="w-full px-4 py-3 border border-opeari-border/50 rounded-xl focus:ring-2 focus:ring-opeari-green focus:outline-none focus:border-transparent transition-all"
            placeholder={placeholder}
            maxLength={maxLength}
        />
        {subtext && <p className="text-[11px] text-[#546E5C] mt-1">{subtext}</p>}
    </div>
);

export const PhoneInput = ({ label, value, onChange, required, placeholder }: any) => {

    // Format: (555) 555-5555
    const formatPhone = (input: string) => {
        const clean = input.replace(/\D/g, '');
        // Limit to 10 digits
        const truncated = clean.substring(0, 10);

        if (truncated.length > 6) {
            return `(${truncated.slice(0, 3)}) ${truncated.slice(3, 6)}-${truncated.slice(6)}`;
        } else if (truncated.length > 3) {
            return `(${truncated.slice(0, 3)}) ${truncated.slice(3)}`;
        } else if (truncated.length > 0) {
            return `(${truncated}`;
        }
        return truncated;
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        // If user is deleting, allow it. If adding, check length.
        const newClean = e.target.value.replace(/\D/g, '');

        // Prevent adding more if we already have 10 and user is trying to add digits
        if (newClean.length > 10) return;

        // Apply formatting
        const formatted = formatPhone(newClean);
        onChange(formatted);
    };

    return (
        <div className="w-full">
            <label className="block text-xs font-bold text-opeari-heading uppercase tracking-wide mb-1.5">
                {label} {required && <span className="text-[#B3261E]">*</span>}
            </label>
            <input
                type="tel"
                value={value || ''}
                onChange={handleChange}
                className="w-full px-4 py-3 border border-opeari-border/50 rounded-xl focus:ring-2 focus:ring-opeari-green focus:outline-none focus:border-transparent transition-all placeholder:text-[#8a9b90]"
                placeholder={placeholder || "(555) 555-5555"}
            />
        </div>
    );
};

export const InfoBanner = ({ children }: { children: ReactNode }) => (
    <div className="bg-[#e8f5f0] border-l-4 border-opeari-heading p-4 rounded-r-lg">
        <p className="text-opeari-heading text-sm leading-relaxed">{children}</p>
    </div>
);

export const SelectionCard = ({ icon: Icon, label, desc, selected, onClick, isCheckboxStyle }: any) => (
    <div onClick={onClick} className={`p-4 rounded-2xl border-2 cursor-pointer transition-all flex items-center gap-3 relative overflow-hidden h-full ${selected ? 'border-[#1e6b4e] bg-[#e8f5f0] shadow-sm' : 'border-[#8BD7C7]/60 bg-white hover:border-[#1e6b4e] hover:shadow-sm'}`}>
        {isCheckboxStyle ? (
            <div className={`w-5 h-5 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors ${selected ? 'bg-[#1e6b4e] border-[#1e6b4e]' : 'bg-white border-[#8BD7C7]'}`}>
                <Check size={14} className={`text-white transition-opacity ${selected ? 'opacity-100' : 'opacity-0'}`} />
            </div>
        ) : (
            <div className={`p-2.5 rounded-lg flex-shrink-0 transition-colors ${selected ? 'bg-opeari-green text-white' : 'bg-[#FFF3EC] text-opeari-heading'}`}>
                <Icon size={20} strokeWidth={2} />
            </div>
        )}
        <div className="flex-1 min-w-0">
            <p className="font-bold text-opeari-heading text-[14px] leading-tight break-words pr-2">{label}</p>
            {desc && <p className="text-xs text-[#546E5C] leading-tight mt-0.5 line-clamp-2">{desc}</p>}
        </div>
        {selected && !isCheckboxStyle && <div className="absolute top-2 right-2"><Check size={16} className="text-opeari-green" /></div>}
    </div>
);
