
import { useState, useEffect, useCallback } from 'react';
import {
    Calendar,
    RefreshCw,
    Link2,
    Check,
    Loader2
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import SettingsCard from './SettingsCard';
import TempAvailabilityPanel from './TempAvailabilityPanel';
import { careTypeLabel, describeNeedSchedule, durationBadgeLabel } from '../../lib/sitHelpers';
import { useViewer } from '../../hooks/useViewer';
import { TimePicker } from '../common/TimePicker';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';

// Simple debounce implementation
function debounce<T extends (...args: any[]) => any>(func: T, wait: number) {
    let timeout: ReturnType<typeof setTimeout>;
    return (...args: Parameters<T>) => {
        clearTimeout(timeout);
        timeout = setTimeout(() => func(...args), wait);
    };
}

const DAYS = [
    { value: 'mon', label: 'Mon' },
    { value: 'tue', label: 'Tue' },
    { value: 'wed', label: 'Wed' },
    { value: 'thu', label: 'Thu' },
    { value: 'fri', label: 'Fri' },
    { value: 'sat', label: 'Sat' },
    { value: 'sun', label: 'Sun' },
];
const ALL_DAYS = DAYS.map(d => d.value);
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri'];
const WEEKEND_DAYS = ['sat', 'sun'];

interface SchedulePanelProps {
    formData: any;
    setFormData: (data: any) => void;
    saving: boolean;
    onSave: () => void;
}

export default function SchedulePanel({ formData, setFormData, saving, onSave }: SchedulePanelProps) {
    const { viewer } = useViewer();
    const isCaregiver = viewer?.member?.role === 'caregiver';

    // Schedule State
    const [scheduleLoading, setScheduleLoading] = useState(true);
    const [selectedDays, setSelectedDays] = useState<string[]>([]);
    const [startTime, setStartTime] = useState('09:00');
    const [endTime, setEndTime] = useState('17:00');
    const [flexible, setFlexible] = useState(false);
    const [blocks, setBlocks] = useState<string[]>([]); // members.availability_blocks — onboarding's blocks, owned/clearable here

    // Auto-save Status
    const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

    // Active Care Needs Summary
    const [activeCareNeeds, setActiveCareNeeds] = useState<any[]>([]);
    const [careNeedsLoading, setCareNeedsLoading] = useState(false);

    useEffect(() => {
        if (!viewer?.user?.id) return;
        async function fetchCareNeeds() {
            setCareNeedsLoading(true);
            try {
                const { data, error } = await supabase
                    .from('care_needs')
                    .select('*')
                    .eq('member_id', viewer?.user?.id)
                    .eq('is_active', true)
                    .order('created_at', { ascending: false });
                if (!error && data) setActiveCareNeeds(data);
            } catch (err) {
                console.error('Error fetching care needs:', err);
            } finally {
                setCareNeedsLoading(false);
            }
        }
        fetchCareNeeds();
    }, [viewer?.user?.id]);

    // Load initial schedule
    useEffect(() => {
        if (!viewer?.user?.id) return;

        async function loadSchedule() {
            setScheduleLoading(true);
            try {
                const { data, error } = await supabase
                    .from('members')
                    .select('availability_days, availability_blocks, schedule, schedule_flexible')
                    .eq('id', viewer?.user?.id)
                    .single();

                if (error) throw error;
                setBlocks(Array.isArray(data.availability_blocks) ? data.availability_blocks : []);

                // Load from schedule JSONB if available, fall back to availability_days
                // Schedule JSONB structure: { days, start_time, end_time, flexible }
                if (data.schedule && data.schedule.days) {
                    setSelectedDays(Array.isArray(data.schedule.days) ? data.schedule.days : []);
                    setStartTime(data.schedule.start_time || '09:00');
                    setEndTime(data.schedule.end_time || '17:00');
                    setFlexible(!!data.schedule.flexible);
                } else if (data.availability_days?.length) {
                    // Fallback to old array
                    setSelectedDays(data.availability_days);
                    setStartTime('09:00');
                    setEndTime('17:00');
                    setFlexible(!!data.schedule_flexible);
                }

            } catch (err) {
                console.error('Error loading schedule:', err);
            } finally {
                setScheduleLoading(false);
            }
        }
        loadSchedule();
    }, [viewer?.user?.id]);

    // Debounced Autosave
    const debouncedSave = useCallback(
        debounce(async (days: string[], start: string, end: string, flex: boolean, blks: string[] = []) => {
            if (!viewer?.user?.id) return;
            setSaveStatus('saving');
            try {
                const { error } = await supabase
                    .from('members')
                    .update({
                        availability_days: days,
                        availability_blocks: blks,
                        schedule: {
                            days,
                            start_time: start,
                            end_time: end,
                            flexible: flex,
                        },
                        schedule_flexible: flex,
                    })
                    .eq('id', viewer.user.id);

                if (error) throw error;
                setSaveStatus('saved');
                setTimeout(() => setSaveStatus('idle'), 2000);
            } catch (err) {
                console.error('Error saving schedule:', err);
                setSaveStatus('error');
            }
        }, 1000),
        [viewer?.user?.id]
    );

    // Handlers
    const handleUpdate = (days: string[], start: string, end: string, flex: boolean, blks: string[] = blocks) => {
        setSelectedDays(days);
        setStartTime(start);
        setEndTime(end);
        setFlexible(flex);
        setBlocks(blks);
        debouncedSave(days, start, end, flex, blks);
    };

    const toggleDay = (day: string) => {
        const next = selectedDays.includes(day)
            ? selectedDays.filter(d => d !== day)
            : [...selectedDays, day];
        handleUpdate(next, startTime, endTime, flexible);
    };

    const toggleWeekends = () => {
        const isWeekendsSelected = WEEKEND_DAYS.every(d => selectedDays.includes(d));
        let next: string[];
        if (isWeekendsSelected) {
            next = selectedDays.filter(d => !WEEKEND_DAYS.includes(d));
        } else {
            next = [...new Set([...selectedDays, ...WEEKEND_DAYS])];
        }
        handleUpdate(next, startTime, endTime, flexible);
    };

    const setQuickDays = (days: string[]) => {
        handleUpdate(days, startTime, endTime, flexible);
    };

    const formatDaysSummary = (days: string[]): string => {
        if (days.length === 0) return '';
        if (days.length === 7) return 'Every day';
        if (days.length === 5 && WEEKDAYS.every(d => days.includes(d)) && !WEEKEND_DAYS.some(d => days.includes(d))) return 'Weekdays';
        if (days.length === 2 && WEEKEND_DAYS.every(d => days.includes(d))) return 'Weekends';

        const dayLabels: Record<string, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
        // Sort by standard week order
        const ordered = ALL_DAYS.filter(d => days.includes(d));
        return ordered.map(d => dayLabels[d]).join(', ');
    };

    const formatTimeDisplay = (time: string): string => {
        if (!time) return '';
        const [h, m] = time.split(':').map(Number);
        const hour = h > 12 ? h - 12 : h === 0 ? 12 : h;
        const period = h >= 12 ? 'PM' : 'AM';
        return `${hour}:${m.toString().padStart(2, '0')} ${period}`;
    };

    const isWeekdaysSelected = WEEKDAYS.every(d => selectedDays.includes(d));
    const isWeekendsSelected = WEEKEND_DAYS.every(d => selectedDays.includes(d));


    return (
        <div className="space-y-6 pb-8 max-w-4xl">

            {/* === WEEKLY SCHEDULE === */}
            <div className="relative">
                {/* Save Status Indicator */}
                <div className="absolute top-0 right-0 z-10">
                    <div className="text-sm font-medium h-6 flex items-center justify-end">
                        {saveStatus === 'saving' && (
                            <span className="text-[#546E5C] flex items-center gap-1 bg-white/80 px-2 rounded-full">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving...
                            </span>
                        )}
                        {saveStatus === 'saved' && (
                            <span className="text-[#1e6b4e] flex items-center gap-1 bg-white/80 px-2 rounded-full transition-all">
                                <Check className="w-3.5 h-3.5" /> Saved
                            </span>
                        )}
                        {saveStatus === 'error' && (
                            <span className="text-[#B3261E] flex items-center gap-1 bg-white/80 px-2 rounded-full">
                                Failed to save
                            </span>
                        )}
                    </div>
                </div>

                {scheduleLoading ? (
                    <div className="flex justify-center py-12">
                        <Loader2 className="animate-spin text-[#1e6b4e]" size={24} />
                    </div>
                ) : (
                    <div className="bg-white rounded-2xl p-5 border border-[#8bd7c7]/10 shadow-sm">
                        <h3 className="text-base font-bold text-[#1e6b4e] mb-1">Weekly Availability</h3>
                        <p className="text-xs text-[#546E5C] mb-4">{isCaregiver ? 'Select the days and times you are typically available for care.' : 'Select the days and times you typically need care.'}</p>

                        {/* Day Selector */}
                        <div className="mb-5">
                            <div className="flex flex-wrap gap-2 mb-3">
                                {/* Quick select buttons */}
                                <button type="button" onClick={() => setQuickDays(WEEKDAYS)}
                                    className={`px-3 py-1 rounded-full text-xs font-medium border transition-all ${isWeekdaysSelected ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]' : 'border-[#8bd7c7]/30 text-[#546E5C] hover:border-[#8bd7c7]'
                                        }`}>
                                    Weekdays
                                </button>
                                <button type="button" onClick={() => toggleWeekends()}
                                    className={`px-3 py-1 rounded-full text-xs font-medium border transition-all ${isWeekendsSelected ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]' : 'border-[#8bd7c7]/30 text-[#546E5C] hover:border-[#8bd7c7]'
                                        }`}>
                                    Weekends
                                </button>
                                <button type="button" onClick={() => setQuickDays(ALL_DAYS)}
                                    className={`px-3 py-1 rounded-full text-xs font-medium border transition-all ${selectedDays.length === 7 ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]' : 'border-[#8bd7c7]/30 text-[#546E5C] hover:border-[#8bd7c7]'
                                        }`}>
                                    Every Day
                                </button>
                                {selectedDays.length > 0 && (
                                    <button type="button" onClick={() => setQuickDays([])}
                                        className="px-3 py-1 rounded-full text-xs font-medium border border-[#8bd7c7]/30 text-gray-400 hover:text-[#B3261E] hover:border-red-200 transition-all">
                                        Clear
                                    </button>
                                )}
                            </div>

                            {/* Individual day pills */}
                            <div className="flex gap-2 flex-wrap">
                                {DAYS.map(day => (
                                    <button
                                        key={day.value}
                                        type="button"
                                        onClick={() => toggleDay(day.value)}
                                        className={`w-11 h-11 rounded-full text-xs font-semibold transition-all ${selectedDays.includes(day.value)
                                            ? 'bg-[#1e6b4e] text-white shadow-sm'
                                            : 'bg-gray-50 text-[#546E5C] hover:bg-[#d8f5e5] border border-[#8bd7c7]/10'
                                            }`}
                                    >
                                        {day.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Time Range — only show when days are selected */}
                        {selectedDays.length > 0 && (
                            <div className="border-t border-[#8bd7c7]/10 pt-4 animate-fade-in">
                                <label className="block text-xs font-semibold text-[#1e6b4e] mb-2">Typical Hours</label>
                                <div className="flex items-center gap-3">
                                    <TimePicker
                                        value={startTime}
                                        onChange={(val) => handleUpdate(selectedDays, val, endTime, flexible)}
                                    />
                                    <span className="text-sm text-[#546E5C] font-medium">to</span>
                                    <TimePicker
                                        value={endTime}
                                        onChange={(val) => handleUpdate(selectedDays, startTime, val, flexible)}
                                    />
                                </div>
                                {startTime && endTime && startTime >= endTime && (
                                    <p className="text-xs text-[#9C4A1F] mt-2">End time should be after start time</p>
                                )}
                            </div>
                        )}

                        <div className="mt-4 pt-4 border-t border-[#8bd7c7]/10">
                            <label className="block text-xs font-semibold text-[#1e6b4e] mb-2">Times of day</label>
                            <div className="flex gap-2 flex-wrap">
                                {[['morning','Morning'],['afternoon','Afternoon'],['evening','Evening'],['overnight','Overnight']].map(([v,l]) => (
                                    <button key={v} type="button" aria-pressed={blocks.includes(v)}
                                        onClick={() => handleUpdate(selectedDays, startTime, endTime, flexible, blocks.includes(v) ? blocks.filter(b => b !== v) : [...blocks, v])}
                                        className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${blocks.includes(v) ? 'bg-[#1e6b4e] text-white border-[#1e6b4e]' : 'border-[#8bd7c7]/30 text-[#546E5C]'}`}>{l}</button>
                                ))}
                            </div>
                        </div>

                        {/* Flexible toggle */}
                        <div className="mt-4 pt-4 border-t border-[#8bd7c7]/10 flex items-center justify-between">
                            <div>
                                <p className="text-sm font-semibold text-[#1e6b4e]">My schedule is flexible</p>
                                <p className="text-xs text-[#546E5C]">I'm open to adjusting days or times</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => handleUpdate(selectedDays, startTime, endTime, !flexible)}
                                className="relative w-11 h-6 rounded-full transition-colors"
                                style={{ backgroundColor: flexible ? '#1e6b4e' : '#d1d5db' }}
                            >
                                <div className="absolute top-0.5 w-5 h-5 bg-white rounded-full shadow-sm transition-all"
                                    style={{ left: flexible ? '22px' : '2px' }} />
                            </button>
                        </div>

                        {/* Summary — one string, one span (build #22):
                            the old three-node JSX join dropped the
                            space and rendered "Fri,9:00 AM". */}
                        {selectedDays.length > 0 && startTime && endTime && (
                            <div className="mt-4 bg-[#d8f5e5]/30 rounded-xl p-3 border border-[#8bd7c7]/20">
                                <p className="text-sm text-[#1e6b4e]">
                                    {`${formatDaysSummary(selectedDays)}, ${formatTimeDisplay(startTime)} – ${formatTimeDisplay(endTime)}${flexible ? ' · Flexible' : ''}`}
                                </p>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* === TEMPORARY CHANGES (caregivers only, 2026-12-11) === */}
            {(viewer?.member?.role === 'caregiver' || viewer?.member?.role === 'both') && viewer?.user?.id && (
                <TempAvailabilityPanel memberId={viewer.user.id} />
            )}

            {/* === ACTIVE CARE NEEDS SUMMARY === */}
            <div className="bg-white rounded-2xl p-5 border border-[#8bd7c7]/10 shadow-sm">
                <div className="flex items-center justify-between mb-3">
                    <div>
                        <h3 className="text-base font-bold text-[#1e6b4e]">Your Care Needs</h3>
                        <p className="text-xs text-[#546E5C]">Active care requests visible to your village</p>
                    </div>
                    <Link
                        to="/village"
                        className="text-xs font-semibold text-[#1e6b4e] hover:underline flex items-center gap-1"
                    >
                        Manage <ArrowRight className="w-3 h-3" />
                    </Link>
                </div>

                {careNeedsLoading ? (
                    <div className="text-sm text-[#546E5C]">Loading...</div>
                ) : activeCareNeeds.length === 0 ? (
                    <div className="border-2 border-dashed border-[#8bd7c7]/30 rounded-xl p-4 text-center">
                        <p className="text-sm text-[#546E5C] mb-1">No active care needs</p>
                        <p className="text-xs text-[#546E5C]/70 mb-3">
                            Post what you're looking for so your village can help
                        </p>
                        <Link
                            to="/village"
                            className="inline-block px-4 py-2 bg-[#1e6b4e] text-white rounded-full text-xs font-semibold hover:bg-[#155a3e] transition-colors"
                        >
                            Post a Care Need
                        </Link>
                    </div>
                ) : (
                    <div className="space-y-2">
                        {activeCareNeeds.map((need: any) => (
                            <div key={need.id} className="flex items-center justify-between p-3 bg-[#f0faf4] rounded-xl">
                                <div>
                                    <div className="flex items-center gap-2">
                                        <span className="text-sm font-semibold text-[#1e6b4e]">
                                            {need.care_type ? careTypeLabel(need.care_type) : (need.name || 'Care Need')}
                                        </span>
                                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${need.duration_type === 'regular' || need.duration_type === 'ongoing' ? 'bg-[#d8f5e5] text-[#1e6b4e]' :
                                                need.duration_type === 'temporary' || need.duration_type === 'short-term' ? 'bg-[#F8C3B3]/60 text-[#1e6b4e]' :
                                                    need.duration_type === 'one-time' ? 'bg-[#F9E3D2] text-[#1e6b4e]' :
                                                        'bg-[#8bd7c7]/40 text-[#1e6b4e]'
                                            }`}>
                                            {durationBadgeLabel(need.duration_type, need.start_date, need.end_date)}
                                        </span>
                                    </div>
                                    <p className="text-xs text-[#546E5C] mt-0.5">
                                        {describeNeedSchedule(need)}
                                    </p>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* === CALENDAR INTEGRATION === */}
            <SettingsCard title="Calendar Integration" description="Connect your calendar to automatically sync your availability" icon={Link2}>
                <div className="flex flex-wrap gap-3">
                    {['Google Calendar', 'Apple Calendar', 'Outlook'].map(cal => (
                        <div key={cal}
                            className="flex items-center gap-2 px-4 py-3 rounded-2xl"
                            style={{ border: '2px solid rgba(139,215,199,0.3)', opacity: 0.6, cursor: 'default' }}>
                            <Calendar className="w-5 h-5" style={{ color: '#6B7280' }} />
                            <span style={{ color: '#1E6B4E' }} className="font-semibold">{cal}</span>
                        </div>
                    ))}
                </div>
                <p className="text-xs mt-3" style={{ color: '#546E5C' }}>
                    Calendar sync coming soon
                </p>
            </SettingsCard>

            {/* === NOTIFICATIONS === */}
            <SettingsCard>
                <div className="space-y-6">
                    {/* Schedule Notification — Custom Toggle */}
                    <div style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '16px',
                        borderRadius: '12px',
                        border: '2px solid rgba(139,215,199,0.3)',
                        backgroundColor: 'white',
                    }}>
                        <div>
                            <p style={{ fontWeight: 600, color: '#1E6B4E', fontSize: '14px', margin: 0 }}>
                                Schedule notifications
                            </p>
                            <p style={{ color: '#6B7280', fontSize: '13px', margin: '4px 0 0' }}>
                                {isCaregiver
                                    ? 'Get notified when families need care during your available times'
                                    : 'Get notified when matches become available during your selected times'}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setFormData({
                                ...formData,
                                notification_prefs: {
                                    ...(formData.notification_prefs || {}),
                                    schedule_updates: !(formData.notification_prefs?.schedule_updates ?? true)
                                }
                            })}
                            style={{
                                width: '48px',
                                height: '28px',
                                borderRadius: '14px',
                                border: 'none',
                                cursor: 'pointer',
                                position: 'relative',
                                transition: 'background-color 0.2s',
                                backgroundColor: (formData.notification_prefs?.schedule_updates ?? true) ? '#1E6B4E' : '#D1D5DB',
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
                                left: (formData.notification_prefs?.schedule_updates ?? true) ? '23px' : '3px',
                                boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                            }} />
                        </button>
                    </div>
                </div>
            </SettingsCard>

            {/* === INFO CALLOUT === */}
            <div className="flex gap-3 p-4 rounded-2xl"
                style={{ backgroundColor: 'rgba(139,215,199,0.1)', border: '1px solid rgba(139,215,199,0.2)' }}>
                <RefreshCw className="w-5 h-5 flex-shrink-0 mt-0.5" style={{ color: '#1E6B4E' }} />
                <p className="text-sm leading-relaxed" style={{ color: '#6B7280' }}>
                    {isCaregiver
                        ? 'Your schedule will repeat weekly. Update it anytime to reflect your availability. Families searching for care will see your current schedule.'
                        : 'Your schedule will repeat weekly. You can update it anytime to reflect changes in your availability. Matches are updated daily based on your current schedule.'}
                </p>
            </div>

            {/* Footer - Save Preferences */}
            <div className="flex justify-end gap-3 pt-4 border-t border-[#8bd7c7]/10">
                <div className="flex-1 flex items-center">
                    <p className="text-xs text-gray-400 italic">
                        Note: Schedule grid saves automatically. Use this button for Notification settings.
                    </p>
                </div>
                <button
                    type="button"
                    onClick={() => onSave()}
                    disabled={saving}
                    style={{
                        padding: '10px 24px',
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
                    {saving ? 'Saving Prefs...' : 'Save Preferences'}
                </button>
            </div>
        </div>
    );
}
