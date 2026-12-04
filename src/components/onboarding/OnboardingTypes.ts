export interface Child {
    id: string
    firstName: string
    nickname: string
    birthYear: string // Changed from age to birthYear
    month?: string
}

export interface OnboardingData {
    firstName: string
    lastName: string
    email: string
    zipCode: string
    neighborhood: string
    // careOptions: string[] // Deprecated
    careNeedOptions: string[]
    careOfferOptions: string[]
    careSpecificNeeds?: string // Renamed from specificNeeds to match usage if needed, or alias
    // actually usage in CareNeedsStep uses 'careSpecificNeeds'. 
    // The previous interface had 'specificNeeds'.
    // Let's unify to 'careSpecificNeeds' as used in new CareNeedsStep code.
    scheduleFlexible: boolean
    schedule: Record<string, string[]>
    kids: Child[]
    expecting: boolean
    expectingTiming?: string
    password?: string

    // Critical Data Consistency Updates
    intent: 'family' | 'caregiver' | null // Renamed from userIntent
    hostingInterest: boolean // Moved from local state to persisted data

    // Intel-Lite Fields
    targetBudget: string; // Range bucket e.g. "$25-30"
    currentCareSetup: string;

    caregiverWorkTypes: string[]
    readyToStart: boolean

    // Caregiver Specific
    phone?: string
    contactTime?: string
    caregiverRole?: string
    secondaryRoles?: string[]
    yearsExperience?: string
    ageGroups?: string[]
    certifications?: string[]
    bio?: string
    scheduleNotes?: string
    referrals?: { name: string; email: string; phone: string; relation: string; description: string }[]
    availabilityType?: string
    hourlyRate?: string
    logistics?: string[]
    photoUrl?: string
    avatarId?: string
    skipped?: boolean
}

export const INITIAL_DATA: OnboardingData = {
    firstName: '',
    lastName: '',
    email: '',
    zipCode: '',
    neighborhood: '',
    // careOptions: [],
    careNeedOptions: [],
    careOfferOptions: [],
    careSpecificNeeds: '',
    scheduleFlexible: true,
    schedule: {},
    kids: [],
    expecting: false,
    expectingTiming: '',
    password: '',

    intent: null,
    hostingInterest: false,
    targetBudget: '',
    currentCareSetup: '',

    caregiverWorkTypes: [],
    readyToStart: false,
    phone: '',
    contactTime: '',
    caregiverRole: '',
    secondaryRoles: [],
    yearsExperience: '',
    ageGroups: [],
    certifications: [],
    bio: '',
    availabilityType: '',
    scheduleNotes: '',
    referrals: [],

    hourlyRate: '',
    logistics: [],
    // Polish
    photoUrl: '',
    avatarId: '',
    skipped: false
}

export const STEPS = [
    { id: 0, img: '/opeari-welcome-green.webp', text: "It takes a village.\nLet's build yours." },
    { id: 1, img: '/opeari-welcome-green.webp', text: "You're early — and that matters. Early families help shape how Opeari grows in their neighborhood.", textCaregiver: "You're early — and that matters. You're helping us build a trusted foundation for local care." },
    { id: 2, img: '/opeari-explore.webp', text: "No pressure. Just possibilities. We'll figure out what works together.", textCaregiver: "Great caregivers make great villages. Let's connect you with families who need you." },
    { id: 3, img: '/opeari-happy.webp', text: "Flexibility is the whole point. Most families don't have a fixed schedule — and that's okay.", textCaregiver: "Flexibility works both ways. You set the terms that work for your life." },
    { id: 4, img: '/opeari-connect.webp', text: "Your family. Your village. Care with people who already know you — or who come recommended by someone who does.", textCaregiver: "Trust is everything. We help you find families where you'll be valued." },
    { id: 5, img: '/opeari-proud.webp', text: "Almost there. Save your progress so you can come back anytime." },
    { id: 6, img: '/opeari-village-hero.webp', text: "Welcome to the neighborhood!\nLet's say hello to your future village." },
]
