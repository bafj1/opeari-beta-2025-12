// Minimal onboarding (2026-12-10). The village-era fields are gone:
// no references, hosting, Find Support chips, dead role/logistics
// chips, budget, or account screen. Every field here has a reader.
import type { ServiceKind } from '../../lib/onboardingModel';

export interface Child { id: string; firstName: string; birthYear: string; month: string }

export interface OnboardingData {
    intent: 'family' | 'caregiver' | null;
    firstName: string; lastName: string; email: string;
    zipCode: string; phone: string; neighborhood: string;
    services: ServiceKind[];
    nannyShareInterest: boolean;
    kids: Child[];
    // Caregiver, all real matching/profile fields
    areas: string[]; ageGroups: string[]; yearsExperience: string;
    bio: string; hourlyRate: string; languages: string[];
    days: string[]; blocks: string[];
}

export const INITIAL_DATA: OnboardingData = {
    intent: null, firstName: '', lastName: '', email: '', zipCode: '',
    phone: '', neighborhood: '', services: [], nannyShareInterest: false,
    kids: [], areas: [], ageGroups: [], yearsExperience: '', bio: '',
    hourlyRate: '', languages: [], days: [], blocks: [],
};

// Desktop side panel: original mascot art already on the site, plain
// words, no village-era promises.
export const STEPS = [
    { id: 0, img: '/opeari-welcome-green.webp', text: "You're in.\nLet's make sure we have you right." },
    { id: 1, img: '/opeari-explore.webp', text: 'Only what helps us match you well. Nothing else.' },
    { id: 2, img: '/opeari-happy.webp', text: 'You can set any of this up later.' },
    { id: 3, img: '/opeari-connect.webp', text: 'Real days help real families find you.' },
];
