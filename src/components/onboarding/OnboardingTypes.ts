// Minimal onboarding, approved-mock direction (2026-12-11).
export interface Child { id: string; firstName: string; birthYear: string; month: string; existing?: boolean }
export interface OnboardingData {
    intent: 'family' | 'caregiver' | null;
    firstName: string; lastName: string; email: string;
    zipCode: string; phone: string; city: string; neighborhood: string;
    locationDisplay: 'city' | 'neighborhood' | 'hidden'; // hidden = privacy_show_location false, one control
    careDetails: string[]; exploreInterests: string[];
    /** Ambiguous legacy (nanny/babysitting) kept visible + removable. */
    legacyPreserved: string[];
    kids: Child[]; expecting: boolean; expectingTiming: string;
    travelMiles: number | null; travelFlexible: boolean; appearInSearch: boolean;
    ageGroups: string[]; yearsExperience: string;
    bio: string; hourlyRate: string; languages: string[];
    days: string[]; blocks: string[];
}
export const INITIAL_DATA: OnboardingData = {
    intent: null, firstName: '', lastName: '', email: '', zipCode: '',
    phone: '', city: '', neighborhood: '', locationDisplay: 'city',
    careDetails: [], exploreInterests: [], legacyPreserved: [], kids: [], travelMiles: null, travelFlexible: false,
    appearInSearch: false, ageGroups: [], yearsExperience: '', bio: '',
    hourlyRate: '', languages: [], days: [], blocks: [], expecting: false, expectingTiming: '',
};
export const STEPS = [
    { id: 0, img: '/opeari-welcome-green.webp', text: "You're in.", textEs: 'Ya estás dentro.' },
    { id: 1, img: '/opeari-explore.webp', text: 'Only what helps us match you well.', textEs: 'Solo lo que ayuda a encontrar una buena coincidencia.' },
    { id: 2, img: '/opeari-happy.webp', text: 'You can set any of this up later.', textEs: 'Puedes configurar cualquiera de estas cosas después.' },
    { id: 3, img: '/opeari-connect.webp', text: 'Real days help real families find you.', textEs: 'Los días reales ayudan a que familias reales te encuentren.' },
    { id: 4, img: '/opeari-proud.webp', text: 'Discovery is your choice.', textEs: 'Aparecer en búsquedas es tu elección.' },
];
