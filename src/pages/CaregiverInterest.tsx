import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { CheckCircle, AlertCircle } from 'lucide-react';
import { strings, useLang } from '../lib/i18n';
import { SERVICE_KINDS, type ServiceKind } from '../lib/serviceKinds';
import LogoLink from '../components/common/LogoLink';

export default function CaregiverInterest() {
    const lang = useLang();
    const t = strings(lang);
    const ci = t.caregiverInterest;

    // Kind labels are the referral form's label set (the referral
    // section's svc* keys) — one vocabulary across the funnel. The
    // stored role value is the canonical ServiceKind key, the same
    // value pending_referrals.caretaker_services and
    // caregiver_profiles.service_interests carry. (Before
    // 2026-12-06 this dropdown stored pre-taxonomy identity labels
    // — "Professional nanny", "College student", "Other" — in the
    // same free-text column; historical rows keep those strings,
    // and the admin queue renders a kind key through
    // serviceKindLabel with the raw string as fallback.)
    const kindLabels: Record<ServiceKind, string> = {
        babysitting: t.referral.svcBabysitting,
        nanny: t.referral.svcNanny,
        live_in_nanny: t.referral.svcLiveInNanny,
        birth_doula: t.referral.svcBirthDoula,
        postpartum_doula: t.referral.svcDoula,
        night_nurse: t.referral.svcNightNurse,
        pet_care: t.referral.svcPetCare,
    };

    // Experience values are stored verbatim (the historical
    // strings); only the displayed label follows the language.
    const experienceOptions = [
        { value: 'New', label: ci.expNew },
        { value: '1–2 years', label: ci.exp1_2 },
        { value: '3–5 years', label: ci.exp3_5 },
        { value: '5–10 years', label: ci.exp5_10 },
        { value: '10+ years', label: ci.exp10plus },
    ];

    const [formData, setFormData] = useState({
        first_name: '',
        last_name: '',
        email: '',
        zip: '',
        role: '',
        experience: '',
        notes: ''
    });

    const [status, setStatus] = useState<'idle' | 'submitting' | 'success' | 'duplicate' | 'error'>('idle');
    // Fix pass: the page is public now, so it carries the same
    // honeypot the waitlist form uses — a filled trap field reads
    // as a quiet success and writes nothing.
    const [honeypot, setHoneypot] = useState('');

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        setFormData({ ...formData, [e.target.name]: e.target.value });
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (honeypot) {
            setStatus('success');
            return;
        }
        setStatus('submitting');

        const { error } = await supabase
            .from('caregiver_interest')
            .insert([formData]);

        if (error) {
            console.error('Error submitting caregiver interest:', error);
            if (error.code === '23505') { // Unique violation
                setStatus('duplicate');
            } else {
                setStatus('error');
            }
        } else {
            setStatus('success');
        }
    };

    if (status === 'success') {
        return (
            <div className="min-h-screen bg-opeari-bg flex items-center justify-center p-4">
                <div className="bg-white rounded-3xl shadow-card p-8 max-w-md w-full text-center animate-fade-in relative overflow-hidden">
                    <div className="mb-6 flex justify-center">
                        <LogoLink />
                    </div>
                    <div className="text-[#1e6b4e] mb-6 flex justify-center">
                        <CheckCircle size={64} />
                    </div>
                    <h1 className="text-3xl font-bold text-opeari-heading mb-4">
                        {ci.successTitle}
                    </h1>
                    <div className="space-y-4 text-[#546E5C] mb-8">
                        <p>{ci.successBody}</p>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-opeari-bg flex items-center justify-center p-0 md:p-6" style={{ fontFamily: "'Comfortaa', sans-serif" }}>
            <div className="w-full max-w-6xl md:h-[min(800px,90vh)] bg-white md:rounded-3xl md:shadow-[0_25px_50px_-12px_rgba(30,107,78,0.25)] overflow-hidden flex flex-col md:flex-row min-h-screen md:min-h-0">

                {/* LEFT PANEL */}
                <div className="hidden md:flex md:w-[40%] bg-opeari-bg flex-col items-center justify-center p-12 text-center relative transition-all duration-500 border-none">
                    <div className="mb-6 w-56 h-56">
                        <img
                            src="/opeari-match.webp"
                            alt="Caregiver Interest"
                            className="w-full h-full object-contain animate-fade-in"
                        />
                    </div>
                    <p className="text-xl text-[#1e6b4e] font-medium leading-relaxed animate-fade-in whitespace-pre-line">
                        {ci.panelLine}
                    </p>
                </div>

                {/* RIGHT PANEL - FORM */}
                <div className="w-full md:w-[60%] flex flex-col h-full bg-white relative overflow-y-auto">
                    <div className="flex-1 p-6 md:p-12">
                        <div className="max-w-xl mx-auto space-y-6">

                            <LogoLink />

                            <div>
                                <h1 className="text-3xl font-bold text-opeari-heading mb-2">{ci.headline}</h1>
                                <p className="text-[#546E5C]">{ci.intro}</p>
                            </div>

                            <form onSubmit={handleSubmit} className="space-y-4">
                                {/* Honeypot — invisible to people, tempting to bots */}
                                <input
                                    type="text"
                                    name="website"
                                    value={honeypot}
                                    onChange={e => setHoneypot(e.target.value)}
                                    tabIndex={-1}
                                    autoComplete="off"
                                    aria-hidden="true"
                                    style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, opacity: 0 }}
                                />
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="space-y-1">
                                        <label htmlFor="ci-first_name" className="text-sm font-bold text-[#17573F] ml-1">{ci.firstName}</label>
                                        <input
                                            required
                                            id="ci-first_name"
                                            name="first_name"
                                            value={formData.first_name}
                                            onChange={handleChange}
                                            className="w-full p-3 rounded-xl border border-[#546E5C] focus:border-[#1e6b4e] focus:ring-2 focus:ring-[#8bd7c7] outline-none transition-all"
                                            placeholder="Jane"
                                        />
                                    </div>
                                    <div className="space-y-1">
                                        <label htmlFor="ci-last_name" className="text-sm font-bold text-[#17573F] ml-1">{ci.lastName}</label>
                                        <input
                                            required
                                            id="ci-last_name"
                                        name="last_name"
                                            value={formData.last_name}
                                            onChange={handleChange}
                                            className="w-full p-3 rounded-xl border border-[#546E5C] focus:border-[#1e6b4e] focus:ring-2 focus:ring-[#8bd7c7] outline-none transition-all"
                                            placeholder="Doe"
                                        />
                                    </div>
                                </div>

                                <div className="space-y-1">
                                    <label htmlFor="ci-email" className="text-sm font-bold text-[#17573F] ml-1">{ci.email}</label>
                                    <input
                                        required
                                        type="email"
                                        id="ci-email"
                                        name="email"
                                        aria-describedby={status === 'duplicate' ? 'ci-email-note' : undefined}
                                        value={formData.email}
                                        onChange={handleChange}
                                        className="w-full p-3 rounded-xl border border-[#546E5C] focus:border-[#1e6b4e] focus:ring-2 focus:ring-[#8bd7c7] outline-none transition-all"
                                        placeholder="jane@example.com"
                                    />
                                    {status === 'duplicate' && (
                                        <p id="ci-email-note" role="status" className="text-sm text-[#1e6b4e] mt-1 flex items-center gap-1">
                                            <CheckCircle size={14} /> {ci.duplicateNote}
                                        </p>
                                    )}
                                </div>

                                <div className="space-y-1">
                                    <label htmlFor="ci-zip" className="text-sm font-bold text-[#17573F] ml-1">{ci.zip}</label>
                                    <input
                                        required
                                        id="ci-zip"
                                        name="zip"
                                        value={formData.zip}
                                        onChange={handleChange}
                                        className="w-full p-3 rounded-xl border border-[#546E5C] focus:border-[#1e6b4e] focus:ring-2 focus:ring-[#8bd7c7] outline-none transition-all"
                                        placeholder="12345"
                                        pattern="[0-9]{5}"
                                    />
                                </div>

                                <div className="space-y-1">
                                    <label htmlFor="ci-role" className="text-sm font-bold text-[#17573F] ml-1">{ci.roleLabel}</label>
                                    <select
                                        required
                                        id="ci-role"
                                        name="role"
                                        value={formData.role}
                                        onChange={handleChange}
                                        className="w-full p-3 rounded-xl border border-[#546E5C] focus:border-[#1e6b4e] focus:ring-2 focus:ring-[#8bd7c7] outline-none transition-all bg-white"
                                    >
                                        <option value="">{ci.rolePlaceholder}</option>
                                        {SERVICE_KINDS.map(kind => (
                                            <option key={kind} value={kind}>{kindLabels[kind]}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="space-y-1">
                                    <label htmlFor="ci-experience" className="text-sm font-bold text-[#17573F] ml-1">{ci.experienceLabel}</label>
                                    <select
                                        required
                                        id="ci-experience"
                                        name="experience"
                                        value={formData.experience}
                                        onChange={handleChange}
                                        className="w-full p-3 rounded-xl border border-[#546E5C] focus:border-[#1e6b4e] focus:ring-2 focus:ring-[#8bd7c7] outline-none transition-all bg-white"
                                    >
                                        <option value="">{ci.experiencePlaceholder}</option>
                                        {experienceOptions.map(opt => (
                                            <option key={opt.value} value={opt.value}>{opt.label}</option>
                                        ))}
                                    </select>
                                </div>

                                <div className="space-y-1">
                                    <label htmlFor="ci-notes" className="text-sm font-bold text-[#17573F] ml-1">{ci.notesLabel} <span className="text-gray-400 font-normal">{ci.optionalTag}</span></label>
                                    <textarea
                                        id="ci-notes"
                                        name="notes"
                                        value={formData.notes}
                                        onChange={handleChange}
                                        className="w-full p-3 rounded-xl border border-[#546E5C] focus:border-[#1e6b4e] focus:ring-2 focus:ring-[#8bd7c7] outline-none transition-all h-24"
                                        placeholder={ci.notesPlaceholder}
                                    />
                                </div>

                                <div className="pt-4">
                                    <button
                                        type="submit"
                                        disabled={status === 'submitting'}
                                        className="w-full bg-[#1e6b4e] text-white py-4 rounded-xl font-bold hover:bg-[#154d38] transition-all hover:-translate-y-0.5 shadow-button hover:shadow-button-hover disabled:opacity-70 disabled:cursor-not-allowed"
                                    >
                                        {status === 'submitting' ? ci.submitting : ci.submit}
                                    </button>
                                    <p className="text-xs text-gray-400 text-center mt-3">
                                        {ci.privacyNote}
                                    </p>
                                </div>
                                {status === 'error' && (
                                    <div className="p-3 bg-red-50 text-red-600 rounded-lg text-sm flex items-center gap-2">
                                        <AlertCircle size={16} />
                                        {ci.errorText}
                                    </div>
                                )}
                            </form>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
