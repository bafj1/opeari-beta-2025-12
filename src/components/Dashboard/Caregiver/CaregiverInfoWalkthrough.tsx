import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronDown, ChevronUp } from 'lucide-react';
import {
    loadCaregiverWalkthrough, skipCaregiverWalkthroughSection,
    type CaregiverWalkthroughSection, type CaregiverWalkthroughSectionKey,
} from '../../../lib/caregiverWalkthrough';

// "Complete your caregiver profile" (preference intake,
// 2026-12-08) — the guided walk on the caregiver home, the
// mirror of the family's "Complete your children & home info"
// card. Breada's shape (Dec 1, applied to caregivers Dec 8):
// after approval she lands here, and this card walks her
// through the preference record section by section — add it or
// skip it, at her pace, resumable. Each row opens the EXISTING
// editor for that data in Settings; this card is the guide and
// the completion detection only (see lib/caregiverWalkthrough).
//
// Manners: the card never blocks anything and never nags
// anywhere else. A skipped section reads as skipped — a state,
// not a failure — and when every section is done or skipped the
// card collapses to one quiet line with a review entry point.

export default function CaregiverInfoWalkthrough({ memberId }: { memberId: string }) {
    const [sections, setSections] = useState<CaregiverWalkthroughSection[] | null>(null);
    const [expanded, setExpanded] = useState(false);
    const [skipping, setSkipping] = useState<CaregiverWalkthroughSectionKey | null>(null);

    useEffect(() => {
        let active = true;
        loadCaregiverWalkthrough(memberId).then(res => {
            if (active && res.ok) setSections(res.sections);
        });
        return () => { active = false; };
    }, [memberId]);

    // Nothing renders until the real state is known — a 0-of-6
    // flash would be a lie for the seconds the reads take.
    if (!sections) return null;

    const doneCount = sections.filter(s => s.status === 'done').length;
    const skippedCount = sections.filter(s => s.status === 'skipped').length;
    const allSettled = sections.every(s => s.status !== 'todo');

    const skip = async (key: CaregiverWalkthroughSectionKey) => {
        setSkipping(key);
        setSections(prev => (prev || []).map(s => (s.key === key && s.status === 'todo' ? { ...s, status: 'skipped' as const } : s)));
        await skipCaregiverWalkthroughSection(memberId, key);
        setSkipping(null);
    };

    const cardStyle: React.CSSProperties = {
        background: '#fff',
        borderRadius: 24,
        border: '1px solid #8BD7C7',
        boxShadow: '0 10px 32px rgba(30, 107, 78, 0.10)',
        padding: '20px 24px',
    };

    if (allSettled && !expanded) {
        return (
            <section style={{ ...cardStyle, padding: '14px 24px' }}>
                <button
                    type="button"
                    onClick={() => setExpanded(true)}
                    aria-expanded={false}
                    style={{
                        width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                        background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left',
                    }}
                >
                    <span style={{
                        flexShrink: 0, width: 26, height: 26, borderRadius: '50%', background: '#d8f5e5',
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    }}>
                        <Check style={{ width: 15, height: 15, color: '#1E6B4E' }} />
                    </span>
                    <span style={{ flex: 1, fontSize: 14, color: '#2F3E34', fontFamily: 'Inter, sans-serif', lineHeight: 1.45 }}>
                        <strong style={{ fontFamily: 'Comfortaa, sans-serif', color: '#1E6B4E' }}>Your caregiver profile is complete</strong>
                        {' — review anytime'}
                        {skippedCount > 0 && (
                            <span style={{ color: '#546E5C' }}>{` · ${skippedCount} skipped for now`}</span>
                        )}
                    </span>
                    <ChevronDown style={{ width: 18, height: 18, color: '#1E6B4E', flexShrink: 0 }} />
                </button>
            </section>
        );
    }

    return (
        <section style={cardStyle}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                    <h2 style={{ fontFamily: 'Comfortaa, sans-serif', fontWeight: 700, fontSize: 18, color: '#1E6B4E', margin: '0 0 4px' }}>
                        Complete your caregiver profile
                    </h2>
                    <p style={{ fontSize: 13, color: '#546E5C', fontFamily: 'Inter, sans-serif', lineHeight: 1.55, margin: 0 }}>
                        {doneCount} of {sections.length} sections done
                        {skippedCount > 0 && ` · ${skippedCount} skipped for now`}
                        {' — '}add a section whenever you&rsquo;re ready. We introduce you to families using what you share here, and you always choose which opportunities to pursue.
                    </p>
                </div>
                {allSettled && (
                    <button
                        type="button"
                        onClick={() => setExpanded(false)}
                        aria-expanded={true}
                        style={{ background: 'none', border: 'none', padding: 4, cursor: 'pointer', flexShrink: 0 }}
                    >
                        <ChevronUp style={{ width: 18, height: 18, color: '#1E6B4E', flexShrink: 0 }} />
                    </button>
                )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', marginTop: 8 }}>
                {sections.map((s, i) => (
                    <div
                        key={s.key}
                        style={{
                            display: 'flex', alignItems: 'center', gap: 12,
                            padding: '11px 0',
                            borderTop: i > 0 ? '1px solid #EEF3F0' : 'none',
                            fontFamily: 'Inter, sans-serif',
                        }}
                    >
                        <span
                            aria-hidden="true"
                            style={{
                                flexShrink: 0, width: 24, height: 24, borderRadius: '50%',
                                background: s.status === 'done' ? '#1E6B4E' : '#fff',
                                border: s.status === 'done' ? '1.5px solid #1E6B4E' : '1.5px solid #B9CFC2',
                                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                            }}
                        >
                            {s.status === 'done' && <Check style={{ width: 13, height: 13, color: '#fff' }} />}
                            {s.status === 'skipped' && <span style={{ width: 8, height: 2, borderRadius: 2, background: '#B9CFC2' }} />}
                        </span>
                        <span style={{ flex: 1, minWidth: 0 }}>
                            <span style={{ display: 'block', fontSize: 14, fontWeight: 700, color: '#2F3E34', lineHeight: 1.35 }}>
                                {s.title}
                            </span>
                            <span style={{ display: 'block', fontSize: 12.5, color: '#546E5C', lineHeight: 1.45 }}>
                                {s.status === 'skipped' ? 'Skipped — finish anytime.' : s.hint}
                            </span>
                        </span>
                        <Link
                            to={`/settings?tab=${s.settingsTab}`}
                            style={{
                                flexShrink: 0, fontSize: 13, fontWeight: 700, color: '#1E6B4E',
                                fontFamily: 'Comfortaa, sans-serif', textDecoration: 'none',
                                border: '1.5px solid #8BD7C7', borderRadius: 50, padding: '6px 14px',
                                background: s.status === 'done' ? '#fff' : '#F2FAF6',
                            }}
                        >
                            {s.status === 'done' ? 'Review' : s.status === 'skipped' ? 'Finish' : 'Add'}
                        </Link>
                        {s.status === 'todo' && (
                            <button
                                type="button"
                                onClick={() => skip(s.key)}
                                disabled={skipping === s.key}
                                style={{
                                    flexShrink: 0, background: 'none', border: 'none', padding: '6px 2px',
                                    fontSize: 12.5, color: '#546E5C', cursor: 'pointer',
                                    fontFamily: 'Inter, sans-serif', textDecoration: 'underline',
                                }}
                            >
                                Skip for now
                            </button>
                        )}
                    </div>
                ))}
            </div>
        </section>
    );
}
