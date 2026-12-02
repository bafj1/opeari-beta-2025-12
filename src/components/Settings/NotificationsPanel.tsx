import { useState, useEffect } from 'react';
import { Mail, CalendarCheck } from 'lucide-react';
import SettingsCard from './SettingsCard';
import { supabase } from '../../lib/supabase';

interface NotificationsPanelProps {
    formData: any;
    setFormData: (data: any) => void;
    saving: boolean;
    onSave: () => void;
}

// Inline toggle component to avoid SettingsToggle styling issues
function Toggle({ label, description, checked, onChange, disabled = false }: {
    label: string;
    description: string;
    checked: boolean;
    onChange: (val: boolean) => void;
    disabled?: boolean;
}) {
    return (
        <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            padding: '16px',
            borderRadius: '12px',
            border: '2px solid rgba(139,215,199,0.3)',
            backgroundColor: 'white',
            opacity: disabled ? 0.6 : 1,
        }}>
            <div style={{ flex: 1, marginRight: '16px' }}>
                <p style={{ fontWeight: 600, color: '#1E6B4E', fontSize: '14px', margin: 0, fontFamily: 'Comfortaa, sans-serif' }}>
                    {label}
                </p>
                <p style={{ color: '#6B7280', fontSize: '13px', margin: '4px 0 0', lineHeight: 1.4 }}>
                    {description}
                </p>
            </div>
            <button
                type="button"
                onClick={() => !disabled && onChange(!checked)}
                style={{
                    width: '48px',
                    height: '28px',
                    borderRadius: '14px',
                    border: 'none',
                    cursor: disabled ? 'not-allowed' : 'pointer',
                    position: 'relative',
                    transition: 'background-color 0.2s',
                    backgroundColor: checked ? '#1E6B4E' : '#D1D5DB',
                    flexShrink: 0,
                }}
            >
                <div style={{
                    width: '22px',
                    height: '22px',
                    borderRadius: '50%',
                    backgroundColor: 'white',
                    position: 'absolute',
                    top: '3px',
                    transition: 'left 0.2s',
                    left: checked ? '23px' : '3px',
                    boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                }} />
            </button>
        </div>
    );
}

export default function NotificationsPanel({ formData, setFormData, saving, onSave }: NotificationsPanelProps) {
    // Initialize notification prefs with simplified defaults
    const [prefs, setPrefs] = useState(() => {
        return formData.notification_prefs || {
            in_app: {
                new_connections: true,
                messages: true,
                village_updates: true,
            },
            email: {
                weekly_summary: true,
                connection_alerts: true,
                newsletter: false,
                product_updates: true,
            },
        };
    });

    // Update formData whenever prefs change
    useEffect(() => {
        setFormData({ ...formData, notification_prefs: prefs });
    }, [prefs]);

    // Generic toggle handler (in-app toggles are hidden until they are wired — see build record)
    const updateEmail = (key: string, value: boolean) => {
        setPrefs((prev: any) => ({ ...prev, email: { ...prev.email, [key]: value } }));
    };

    // Build #10 (round 4, F7): the care-day digest. The care fan-out
    // (SitPage's notifyOtherSide) reads notification_prefs.care_day:
    // 'all' hears every update as it lands; 'key' quiets the
    // play-by-play and keeps the urgent updates and the summary.
    // Until a member chooses, a co-parent's default IS 'key' — so
    // the control shows that default honestly instead of pretending
    // the drip is on. The fan-out applies the same rule.
    const [isCoParent, setIsCoParent] = useState(false);
    useEffect(() => {
        let active = true;
        (async () => {
            try {
                const { data: { user } } = await supabase.auth.getUser();
                if (!user || !active) return;
                const { data: needs } = await supabase
                    .from('care_needs')
                    .select('id')
                    .eq('co_parent_member_id', user.id)
                    .limit(1);
                if (!active) return;
                if (needs && needs.length > 0) { setIsCoParent(true); return; }
                const { data: sits } = await supabase
                    .from('sits')
                    .select('id')
                    .eq('co_parent_member_id', user.id)
                    .limit(1);
                if (active && sits && sits.length > 0) setIsCoParent(true);
            } catch { /* the default simply stays 'all' */ }
        })();
        return () => { active = false; };
    }, []);
    const careDayStored = (prefs as any)?.care_day;
    const careDay: 'all' | 'key' = careDayStored === 'key' || careDayStored === 'all'
        ? careDayStored
        : (isCoParent ? 'key' : 'all');
    const updateCareDay = (value: 'all' | 'key') => {
        setPrefs((prev: any) => ({ ...prev, care_day: value }));
    };

    return (
        <form onSubmit={(e) => { e.preventDefault(); onSave(); }} className="space-y-6 pb-8 max-w-3xl">

            {/* === EMAIL PREFERENCES === */}
            <SettingsCard title="Email Preferences" description="Choose what emails you receive from Opeari" icon={Mail}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <Toggle
                        label="Connection & Message Alerts"
                        description="Get emailed when you receive a new connection request or message"
                        checked={prefs.email?.connection_alerts ?? true}
                        onChange={(val) => updateEmail('connection_alerts', val)}
                    />
                </div>

                {/* Email note */}
                <div style={{
                    marginTop: '16px',
                    padding: '12px 16px',
                    borderRadius: '12px',
                    backgroundColor: 'rgba(139,215,199,0.1)',
                    border: '1px solid rgba(139,215,199,0.2)',
                }}>
                    <p style={{ color: '#6B7280', fontSize: '13px', margin: 0, lineHeight: 1.5 }}>
                        You can unsubscribe from any email by clicking the link at the bottom of the message.
                        We'll always send essential account and security emails.
                    </p>
                </div>
            </SettingsCard>

            {/* === CARE DAY UPDATES (build #10, F7) === */}
            <SettingsCard title="Care Day Updates" description="How much of a care day lands in your notifications" icon={CalendarCheck}>
                <div role="radiogroup" aria-label="Care day updates" style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    {([
                        {
                            value: 'all' as const,
                            label: 'Every update',
                            description: 'Meals, naps, photos and notes reach your notifications as the sitter posts them.',
                        },
                        {
                            value: 'key' as const,
                            label: 'Just the important ones',
                            description: 'The play-by-play stays on the care page. Your notifications keep the urgent updates and the end-of-care summary.',
                        },
                    ]).map(option => {
                        const active = careDay === option.value;
                        return (
                            <button
                                key={option.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                onClick={() => updateCareDay(option.value)}
                                style={{
                                    textAlign: 'left',
                                    padding: '14px 16px',
                                    borderRadius: '12px',
                                    border: active ? '2px solid #1E6B4E' : '2px solid rgba(139,215,199,0.3)',
                                    backgroundColor: active ? 'rgba(139,215,199,0.12)' : 'white',
                                    cursor: 'pointer',
                                }}
                            >
                                <p style={{ fontWeight: 600, color: '#1E6B4E', fontSize: '14px', margin: 0, fontFamily: 'Comfortaa, sans-serif' }}>
                                    {option.label}
                                </p>
                                <p style={{ color: '#6B7280', fontSize: '13px', margin: '4px 0 0', lineHeight: 1.4 }}>
                                    {option.description}
                                </p>
                            </button>
                        );
                    })}
                </div>
                <p style={{ color: '#6B7280', fontSize: '13px', margin: '14px 0 0', lineHeight: 1.5 }}>
                    Urgent updates and the care summary always reach you — by email as well — whichever you choose here.
                    {careDayStored !== 'key' && careDayStored !== 'all' && isCoParent
                        ? ' As a co-parent, "Just the important ones" is your default until you choose.'
                        : ''}
                </p>
            </SettingsCard>

            {/* === FOOTER === */}
            <div style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: '12px',
                paddingTop: '16px',
            }}>
                <button
                    type="submit"
                    disabled={saving}
                    style={{
                        padding: '12px 32px',
                        backgroundColor: '#1E6B4E',
                        color: 'white',
                        fontWeight: 600,
                        borderRadius: '50px',
                        border: 'none',
                        cursor: saving ? 'not-allowed' : 'pointer',
                        opacity: saving ? 0.5 : 1,
                        fontSize: '14px',
                        fontFamily: 'Comfortaa, sans-serif',
                        transition: 'all 0.2s',
                    }}
                >
                    {saving ? 'Saving...' : 'Save Preferences'}
                </button>
            </div>
        </form>
    );
}
