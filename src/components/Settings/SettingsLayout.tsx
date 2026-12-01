import React from 'react';
import { Link } from 'react-router-dom';
import { HOME_PAGE_BACKGROUND, GroupBandHeading } from '../Dashboard/homeChrome';
import {
    ChevronLeft,
    User,
    Calendar,
    Bell,
    Shield,
    Star,
    Lock,
    Baby,
    Eye,
    MessageSquare,
    Home,
    History
} from 'lucide-react';

interface NavItem {
    id: string;
    label: string;
    icon: React.ElementType;
}

interface NavSection {
    title: string;
    items: NavItem[];
}

interface SettingsLayoutProps {
    activeTab: string;
    onTabChange: (id: string) => void;
    /** Round 3: Availability is caregiver-only — parents lose the
     *  section entirely (a product decision, not a loading state). */
    hideSchedule?: boolean;
    /** Build #21 mobile stack mode: instead of the grouped chip lists
     *  (which pushed the actual settings far down the page), mobile
     *  gets ONE sticky chip row — tapping a chip jump-scrolls to that
     *  section of the single stacked page. Desktop rail unchanged. */
    stackMode?: boolean;
    chips?: { id: string; label: string }[];
    activeSection?: string;
    onChipTap?: (id: string) => void;
    children: React.ReactNode;
}

// Settings pilot (2026-11-29): the groups now speak the same
// language as the More page — Your account / Your care /
// Notifications / Support — so a member who learned the groups in
// More finds the same groups here. Same sections, same labels,
// same order of ideas; only the grouping changed.
const navSections: NavSection[] = [
    {
        title: 'Your account',
        items: [
            { id: 'profile', label: 'Profile', icon: User },
            { id: 'account', label: 'Account', icon: Lock },
            { id: 'privacy', label: 'Privacy', icon: Eye },
        ],
    },
    {
        title: 'Your care',
        items: [
            { id: 'children', label: 'Children', icon: Baby },
            { id: 'home', label: 'Home Details', icon: Home },
            { id: 'schedule', label: 'Availability', icon: Calendar },
            { id: 'history', label: 'History', icon: History },
            { id: 'reviews', label: 'Endorsements', icon: Star },
        ],
    },
    {
        title: 'Notifications',
        items: [
            { id: 'notifications', label: 'Notifications', icon: Bell },
        ],
    },
    {
        title: 'Support',
        items: [
            { id: 'safety', label: 'Safety', icon: Shield },
            { id: 'feedback', label: 'Share Feedback', icon: MessageSquare },
        ],
    },
];

export default function SettingsLayout({ activeTab, onTabChange, hideSchedule = false, stackMode = false, chips = [], activeSection, onChipTap, children }: SettingsLayoutProps) {
    // Round-3 exception to the complete-for-everyone list below:
    // Availability is a caregiver concept, so parents never see it.
    // Decided by the parent page from the member's role, not by this
    // layout's loading state.
    const sections = hideSchedule
        ? navSections.map((s) => ({ ...s, items: s.items.filter((i) => i.id !== 'schedule') }))
        : navSections;
    // The section list is COMPLETE for everyone, on every tab. It used
    // to hide Children / Home Details once the viewer's role resolved
    // to caregiver — which made the SETTINGS group visibly lose pills
    // mid-session (e.g. after switching to History, when this layout's
    // own viewer load finished). The list now renders the same groups
    // regardless of role or active tab.
    return (
        <div className="min-h-screen" style={{ background: HOME_PAGE_BACKGROUND }}>
            <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
                {/* Header */}
                <div className="mb-6 sm:mb-8">
                    <Link
                        to="/village"
                        className="inline-flex items-center gap-2 text-[#1e6b4e] hover:text-[#155a3e] transition-colors mb-4"
                    >
                        <ChevronLeft className="w-4 h-4" />
                        <span className="text-sm font-medium">Back to Home</span>
                    </Link>
                    <h1 className="text-2xl sm:text-3xl font-bold text-[#1e6b4e] mb-2" style={{ fontFamily: 'Comfortaa, sans-serif' }}>Settings</h1>
                    <p className="text-sm sm:text-base text-[#546E5C]">Manage your account and preferences</p>
                </div>

                <div className="flex flex-col lg:flex-row gap-6">
                    {/* Sidebar Navigation - Desktop */}
                    <aside className="hidden lg:block lg:w-64 flex-shrink-0">
                        {/* Settings facelift (round 11): the rail card
                            takes the keepsake depth — 24px radius, a
                            full mint border, the green-tinted shadow —
                            and each group heading becomes the band. */}
                        <div
                            className="p-4 sticky top-6"
                            style={{ background: '#fff', borderRadius: 24, border: '1px solid #8BD7C7', boxShadow: '0 10px 32px rgba(30, 107, 78, 0.14)' }}
                        >
                            <nav className="space-y-6">
                                {sections.map((section) => (
                                    <div key={section.title}>
                                        <div className="mb-2">
                                            <GroupBandHeading>{section.title}</GroupBandHeading>
                                        </div>
                                        <ul className="space-y-1">
                                            {section.items.map((item) => {
                                                const Icon = item.icon;
                                                const isActive = activeTab === item.id;
                                                return (
                                                    <li key={item.id}>
                                                        <button
                                                            onClick={() => onTabChange(item.id)}
                                                            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-[15px] transition-all text-left ${isActive
                                                                ? 'font-semibold'
                                                                : 'text-[#546E5C] hover:bg-[#8bd7c7]/10 hover:text-[#1e6b4e]'
                                                                }`}
                                                            style={isActive ? { background: '#e8f5f0', color: '#17573F' } : undefined}
                                                        >
                                                            <Icon className="w-4 h-4 flex-shrink-0" />
                                                            <span className="text-sm">{item.label}</span>
                                                        </button>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    </div>
                                ))}
                            </nav>
                        </div>
                    </aside>

                    {/* Mobile Navigation */}
                    {stackMode ? (
                        /* Build #21: one sticky chip row. It pins under
                           the fixed app header; tapping a chip opens
                           that section of the stack and jump-scrolls to
                           it (sections carry the scroll margin). */
                        <div
                            className="lg:hidden sticky z-30 -mx-4 px-4 py-2"
                            style={{ top: 55, background: 'rgba(232,245,241,0.96)', backdropFilter: 'blur(6px)' }}
                        >
                            <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Settings sections">
                                {chips.map((chip) => {
                                    const isActive = (activeSection || activeTab) === chip.id;
                                    return (
                                        <button
                                            key={chip.id}
                                            onClick={() => onChipTap?.(chip.id)}
                                            className={`flex-shrink-0 px-3.5 py-2 rounded-full text-sm transition-all ${isActive
                                                ? 'bg-[#1e6b4e] text-white font-semibold'
                                                : 'font-medium'
                                                }`}
                                            style={isActive ? undefined : { background: '#e8f5f0', color: '#17573F', border: '1px solid rgba(139, 215, 199, 0.45)' }}
                                            aria-current={isActive ? 'true' : undefined}
                                        >
                                            {chip.label}
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ) : (
                    /* A visible section list, not a dropdown, so every
                        section is discoverable */
                    <nav className="lg:hidden" aria-label="Settings sections">
                        {sections.map((section) => (
                            <div key={section.title} className="mb-3">
                                <div className="mb-2">
                                    <GroupBandHeading>{section.title}</GroupBandHeading>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    {section.items.map((item) => {
                                        const Icon = item.icon;
                                        const isActive = activeTab === item.id;
                                        return (
                                            <button
                                                key={item.id}
                                                onClick={() => onTabChange(item.id)}
                                                className={`flex items-center gap-2 px-3.5 py-2 rounded-full text-sm transition-all ${isActive
                                                    ? 'bg-[#1e6b4e] text-white font-semibold'
                                                    : 'font-medium'
                                                    }`}
                                                style={isActive ? undefined : { background: '#e8f5f0', color: '#17573F', border: '1px solid rgba(139, 215, 199, 0.45)' }}
                                                aria-current={isActive ? 'page' : undefined}
                                            >
                                                <Icon className="w-4 h-4 flex-shrink-0" />
                                                {item.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </nav>
                    )}

                    {/* Main Content */}
                    <main className="flex-1 min-w-0 max-w-3xl">
                        {children}
                    </main>
                </div>
            </div>
        </div >
    );
}
