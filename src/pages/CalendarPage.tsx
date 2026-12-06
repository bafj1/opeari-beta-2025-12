import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    ChevronLeft,
    ChevronRight,
    Calendar as CalendarIcon,
    Clock,
    Download,
    ExternalLink
} from 'lucide-react';

import { useViewer } from '../hooks/useViewer';
import { supabase } from '../lib/supabase';
import { kindLabel } from '../lib/sitHelpers';

// ============================================
// TYPES
// ============================================
import { CareNeedForm } from '../components/care-needs/CareNeedForm';
import { HOME_PAGE_BACKGROUND, KEEPSAKE_CARD_CLASS, PEACH_CARD_CLASS } from '../components/Dashboard/homeChrome';
import { CareNeedCard } from '../components/care-needs/CareNeedCard';
import { useCareNeeds } from '../hooks/useCareNeeds';
import type { CareNeed } from '../types/careNeed';

// ============================================
// TYPES
// ============================================

interface CalendarEvent {
    id: string;
    title: string;
    date: Date;
    startTime: string;
    endTime: string;
    type: 'care_need' | 'arrangement' | 'availability';
    color: string;
    status: string; // 'active' | 'seeking' | 'matched' | 'past'
    careNeedId?: string;
    sitId?: string;
    /** The booking's own status when this event stands for a sit
     * (build #26): the day-panel chip reads it so a finished booking
     * says "Completed" — the same word Your Bookings uses — instead
     * of the date-only "Covered"/"Past" displayStatus. displayStatus
     * still drives the dots, colors and filters (build #23). */
    sitStatus?: string;
    /** The ONE status the whole page reads (build #22): the day dot,
     * the side-panel chip and the filters all derive from this. The
     * dot used to come from the sit row while the chip came from the
     * need row — for a sitter (who doesn't own the need) the chip fell
     * through to "Looking" under a green "Covered" dot. */
    displayStatus: 'covered' | 'looking' | 'past';
    /** Build #23: this event is a request a connection sent TO the
     * viewer (she doesn't own the need) — the side panel offers the
     * job page, and the panel names the sender. */
    directed?: boolean;
    fromName?: string;
}

// ============================================
// HELPERS
// ============================================
const DAYS_OF_WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];

const DAY_MAP: Record<string, number> = {
    'sunday': 0, 'sun': 0,
    'monday': 1, 'mon': 1,
    'tuesday': 2, 'tue': 2,
    'wednesday': 3, 'wed': 3,
    'thursday': 4, 'thu': 4,
    'friday': 5, 'fri': 5,
    'saturday': 6, 'sat': 6
};

const formatTime = (time: string) => {
    if (!time) return '';
    const [hours, minutes] = time.split(':');
    const h = parseInt(hours);
    const ampm = h >= 12 ? 'PM' : 'AM';
    const hour = h % 12 || 12;
    return `${hour}:${minutes} ${ampm}`;
};

// ============================================
// COMPONENT
// ============================================
export default function CalendarPage() {
    const navigate = useNavigate();
    const { viewer } = useViewer();

    // Data Hook
    const { careNeeds, isLoading, createCareNeed, updateCareNeed, deleteCareNeed, archiveCareNeed } = useCareNeeds();

    // UI State
    const [currentDate, setCurrentDate] = useState(new Date());
    const [selectedDate, setSelectedDate] = useState<Date | null>(new Date()); // Auto-select today
    const [events, setEvents] = useState<CalendarEvent[]>([]);
    const [sits, setSits] = useState<any[]>([]);

    // Confirmed sits belong on the calendar for everyone on the sit —
    // the sitter, the family, and a shared co-parent.
    useEffect(() => {
        const myId = viewer?.member?.id;
        if (!myId) return;
        let cancelled = false;
        (async () => {
            const { data } = await supabase
                .from('sits')
                .select('id, care_need_id, sit_date, start_time, end_time, children_names, status')
                .or(`caregiver_member_id.eq.${myId},family_member_id.eq.${myId},co_parent_member_id.eq.${myId}`)
                .neq('status', 'cancelled');
            if (!cancelled && data) setSits(data);
        })();
        return () => { cancelled = true; };
    }, [viewer?.member?.id]);

    // Requests directed AT the viewer (build #23). The calendar's
    // need events used to come only from useCareNeeds — the viewer's
    // OWN needs — so a caregiver's calendar showed none of the open
    // requests her families had sent her: no dot, an empty day panel,
    // and "No care needs yet" underneath. The directed record is the
    // care_need notification (sendCareRequestForNeed is the single
    // generator since build #22). RLS lets a member read a
    // connection's needs ("Connected users can view care needs").
    const [directedNeeds, setDirectedNeeds] = useState<any[]>([]);
    const [directedOwners, setDirectedOwners] = useState<Record<string, string>>({});

    useEffect(() => {
        const myId = viewer?.member?.id;
        if (!myId) return;
        let cancelled = false;
        (async () => {
            try {
                const { data: notifs } = await supabase
                    .from('notifications')
                    .select('care_need_id')
                    .eq('user_id', myId)
                    .eq('type', 'care_need')
                    .not('care_need_id', 'is', null);
                const ids = [...new Set((notifs || []).map(n => n.care_need_id).filter(Boolean))];
                if (ids.length === 0) return;
                const { data: needs } = await supabase
                    .from('care_needs')
                    .select('id, member_id, title, kind, care_type, service_type, days_needed, start_date, end_date, start_time, end_time, duration_type, status, is_active, children_display')
                    .in('id', ids)
                    .eq('status', 'open')
                    .eq('is_active', true)
                    .neq('member_id', myId);
                if (cancelled || !needs || needs.length === 0) return;
                setDirectedNeeds(needs);
                const ownerIds = [...new Set(needs.map(n => n.member_id))];
                const { data: owners } = await supabase
                    .from('members_preview')
                    .select('id, first_name, last_initial')
                    .in('id', ownerIds);
                if (!cancelled && owners) {
                    const map: Record<string, string> = {};
                    owners.forEach(o => {
                        map[o.id] = `${o.first_name || ''}${o.last_initial ? ` ${o.last_initial}.` : ''}`.trim();
                    });
                    setDirectedOwners(map);
                }
            } catch { /* the calendar still shows own needs + bookings */ }
        })();
        return () => { cancelled = true; };
    }, [viewer?.member?.id]);

    // Filter State
    const [showActive, setShowActive] = useState(true);
    const [showUpcoming, setShowUpcoming] = useState(true);
    const [showPast, setShowPast] = useState(false);

    // Edit Modal State
    const [showEditNeed, setShowEditNeed] = useState(false);
    const [activeCareNeedToEdit, setActiveCareNeedToEdit] = useState<CareNeed | null>(null);

    // ============================================
    // EFFECTS
    // ============================================

    // Generate Events from Care Needs
    useEffect(() => {
        let calendarEvents: CalendarEvent[] = [];
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const threeMonthsLater = new Date(today);
        threeMonthsLater.setMonth(threeMonthsLater.getMonth() + 3);

        const threeMonthsAgo = new Date(today);
        threeMonthsAgo.setMonth(threeMonthsAgo.getMonth() - 3);

        const STATUS_COLORS = { covered: '#1E6B4E', looking: '#F8C3B3', past: '#D1D5DB' } as const;

        // A need is covered when a booking exists for it (any
        // non-cancelled sit — the sits state already excludes
        // cancelled) or its own status says so.
        const bookedNeedIds = new Set(sits.map(s => s.care_need_id).filter(Boolean));

        // Own needs plus open requests directed at the viewer
        // (build #23), deduped by id — directed events are flagged
        // so the panel can name the sender and link the job page.
        const ownIds = new Set(careNeeds.map(n => n.id));
        const mergedNeeds: { need: any; directed: boolean }[] = [
            ...careNeeds.map(need => ({ need: need as any, directed: false })),
            ...directedNeeds.filter(n => !ownIds.has(n.id)).map(need => ({ need, directed: true })),
        ];

        mergedNeeds.forEach(({ need, directed }) => {
            const scheduleDays = need.days_needed || [];
            const startDate = need.start_date ? new Date(need.start_date) : today;
            const endDate = need.end_date ? new Date(need.end_date) : threeMonthsLater;

            // For ongoing needs without end date, show for next 3 months
            const effectiveEndDate = need.duration_type === 'ongoing' && !need.end_date
                ? threeMonthsLater
                : endDate;

            const needCovered = need.status === 'covered' || need.status === 'confirmed' || need.status === 'filled' || bookedNeedIds.has(need.id);
            const statusFor = (day: Date): CalendarEvent['displayStatus'] => {
                if (day < today) return 'past';
                return needCovered ? 'covered' : 'looking';
            };
            // Chunk 2: travel needs wear the gold tint (blue and
            // purple stay off-palette), whatever their status.
            const isTravel = need.kind === 'travel' || need.care_type === 'travel';
            const pushEvent = (day: Date) => {
                const ds = statusFor(day);
                calendarEvents.push({
                    id: `${need.id}-${day.toISOString().split('T')[0]}`,
                    title: (need as any).title || kindLabel(need),
                    date: new Date(day),
                    startTime: need.start_time || '09:00',
                    endTime: need.end_time || '17:00',
                    type: 'care_need',
                    color: isTravel ? '#C89B3C' : STATUS_COLORS[ds],
                    status: need.status,
                    careNeedId: need.id,
                    displayStatus: ds,
                    directed,
                    fromName: directed ? directedOwners[need.member_id] : undefined,
                });
            };

            if (scheduleDays.length === 0) {
                // One-time needs have no weekday pattern — they belong
                // on their start date (build #22: they used to never
                // appear as need events at all). A date RANGE with no
                // weekday pattern (travel, chunk 2) belongs on every
                // day of the range.
                if (need.start_date) {
                    const start = new Date(`${String(need.start_date).slice(0, 10)}T12:00:00`);
                    const end = need.end_date
                        ? new Date(`${String(need.end_date).slice(0, 10)}T12:00:00`)
                        : start;
                    if (!isNaN(end.getTime()) && end > start) {
                        const cursor = new Date(start);
                        let guard = 0;
                        while (cursor <= end && guard < 62) {
                            pushEvent(new Date(cursor));
                            cursor.setDate(cursor.getDate() + 1);
                            guard += 1;
                        }
                    } else {
                        pushEvent(start);
                    }
                }
                return;
            }

            // Loop through days
            let currentDay = new Date(Math.max(startDate.getTime(), threeMonthsAgo.getTime()));
            const loopEnd = new Date(Math.min(effectiveEndDate.getTime(), threeMonthsLater.getTime()));

            while (currentDay <= loopEnd) {
                const dayOfWeek = currentDay.getDay();
                const dayName = DAYS_OF_WEEK[dayOfWeek].toLowerCase();

                // Check if we need care on this day
                // Handle both full names ("monday") and short names ("mon")
                const isScheduledDay = scheduleDays.some((d: string) => {
                    const normalized = d.toLowerCase();
                    return normalized === dayName ||
                        DAY_MAP[normalized] === dayOfWeek ||
                        normalized.startsWith(dayName.substring(0, 3));
                });

                if (isScheduledDay) pushEvent(currentDay);
                currentDay.setDate(currentDay.getDate() + 1);
            }
        });

        // Confirmed sits as their own events (deduped against a
        // care-need event for the same need on the same day).
        sits.forEach(sit => {
            if (!sit.sit_date) return;
            const dateKey = String(sit.sit_date).slice(0, 10);
            const dup = calendarEvents.find(e => e.careNeedId === sit.care_need_id && e.date.toISOString().split('T')[0] === dateKey);
            if (dup) {
                // The need event stands for this day, but the panel
                // should still deep-link the booking itself.
                if (!dup.sitId) dup.sitId = sit.id;
                if (!dup.sitStatus) dup.sitStatus = sit.status;
                return;
            }
            const d = new Date(`${dateKey}T12:00:00`);
            if (isNaN(d.getTime())) return;
            // 'past' is a DATE judgement — the same one the need path
            // above makes (build #23). This line used to also call a
            // sit 'past' whenever its status was 'completed', so a
            // booking that completed TODAY fell behind the Past
            // toggle (default off) and today showed no dot at all.
            const ds: CalendarEvent['displayStatus'] = d < today ? 'past' : 'covered';
            calendarEvents.push({
                id: `sit-${sit.id}`,
                title: sit.children_names ? `Care for ${sit.children_names}` : 'Childcare',
                date: d,
                startTime: sit.start_time || '09:00',
                endTime: sit.end_time || '17:00',
                type: 'arrangement',
                color: STATUS_COLORS[ds],
                status: sit.status,
                careNeedId: sit.care_need_id || undefined,
                sitId: sit.id,
                sitStatus: sit.status,
                displayStatus: ds,
            });
        });

        // The three toggles filter by the SAME displayStatus the dots
        // and chips show (they used to filter needs by date ranges
        // under Covered/Looking labels).
        calendarEvents = calendarEvents.filter(e =>
            (e.displayStatus === 'covered' && showActive) ||
            (e.displayStatus === 'looking' && showUpcoming) ||
            (e.displayStatus === 'past' && showPast)
        );

        setEvents(calendarEvents);
    }, [careNeeds, directedNeeds, directedOwners, sits, showActive, showUpcoming, showPast]);

    const handleSaveCareNeed = async (data: Partial<CareNeed>) => {
        try {
            if (activeCareNeedToEdit) {
                await updateCareNeed(activeCareNeedToEdit.id, data);
            } else {
                await createCareNeed({
                    ...data,
                    member_id: viewer?.member?.id,
                    is_active: true,
                    area_bucket: 'local',
                } as any);

                // Sync schedule back to member for regular care needs
                if (data.duration_type === 'regular' && data.days_needed && data.days_needed.length > 0 && viewer?.member?.id) {
                    const { supabase } = await import('../lib/supabase');
                    await supabase
                        .from('members')
                        .update({
                            availability_days: data.days_needed,
                            schedule: {
                                days: data.days_needed,
                                start_time: data.start_time || '09:00',
                                end_time: data.end_time || '17:00',
                                flexible: false,
                            },
                        })
                        .eq('id', viewer.member.id);
                }
            }
            setShowEditNeed(false);
            setActiveCareNeedToEdit(null);
        } catch (error) {
            console.error('Error saving care need:', error);
        }
    };

    // ============================================
    // CALENDAR NAVIGATION
    // ============================================
    const goToPreviousMonth = () => {
        setCurrentDate(prev => {
            const newDate = new Date(prev);
            newDate.setMonth(newDate.getMonth() - 1);
            return newDate;
        });
    };

    const goToNextMonth = () => {
        setCurrentDate(prev => {
            const newDate = new Date(prev);
            newDate.setMonth(newDate.getMonth() + 1);
            return newDate;
        });
    };

    const goToToday = () => {
        setCurrentDate(new Date());
        setSelectedDate(new Date());
    };

    // ============================================
    // CALENDAR GRID
    // ============================================
    const getDaysInMonth = (date: Date) => {
        const year = date.getFullYear();
        const month = date.getMonth();
        const firstDay = new Date(year, month, 1);
        const lastDay = new Date(year, month + 1, 0);
        const daysInMonth = lastDay.getDate();
        const startingDay = firstDay.getDay();

        const days: (Date | null)[] = [];

        // Add empty cells for days before the first of the month
        for (let i = 0; i < startingDay; i++) {
            days.push(null);
        }

        // Add days of the month
        for (let i = 1; i <= daysInMonth; i++) {
            days.push(new Date(year, month, i));
        }

        return days;
    };

    const getEventsForDate = (date: Date) => {
        return events.filter(event =>
            event.date.toDateString() === date.toDateString()
        );
    };

    const isToday = (date: Date) => {
        return date.toDateString() === new Date().toDateString();
    };

    const isSelected = (date: Date) => {
        return selectedDate && date.toDateString() === selectedDate.toDateString();
    };

    // ============================================
    // EXPORT FUNCTIONS
    // ============================================
    const generateICSContent = (eventsToExport: CalendarEvent[]) => {
        const icsEvents = eventsToExport.map(event => {
            const startDate = new Date(event.date);
            const [startHour, startMin] = event.startTime.split(':');
            startDate.setHours(parseInt(startHour), parseInt(startMin));

            const endDate = new Date(event.date);
            const [endHour, endMin] = event.endTime.split(':');
            endDate.setHours(parseInt(endHour), parseInt(endMin));

            const formatICSDate = (date: Date) => {
                return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
            };

            return `BEGIN:VEVENT
DTSTART:${formatICSDate(startDate)}
DTEND:${formatICSDate(endDate)}
SUMMARY:${event.title} - Opeari
DESCRIPTION:Care schedule from Opeari
UID:${event.id}@opeari.com
END:VEVENT`;
        }).join('\n');

        return `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//Opeari//Care Calendar//EN
CALSCALE:GREGORIAN
METHOD:PUBLISH
${icsEvents}
END:VCALENDAR`;
    };

    const exportToAppleCalendar = () => {
        const icsContent = generateICSContent(events);
        const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'opeari-care-schedule.ics';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    const exportToGoogleCalendar = () => {
        // For multiple events, we'll export the first upcoming event
        // and provide instructions for the ICS file for all events
        const upcomingEvents = events
            .filter(e => e.date >= new Date())
            .sort((a, b) => a.date.getTime() - b.date.getTime());

        if (upcomingEvents.length === 0) {
            alert('No upcoming events to export');
            return;
        }

        const event = upcomingEvents[0];
        const startDate = new Date(event.date);
        const [startHour, startMin] = event.startTime.split(':');
        startDate.setHours(parseInt(startHour), parseInt(startMin));

        const endDate = new Date(event.date);
        const [endHour, endMin] = event.endTime.split(':');
        endDate.setHours(parseInt(endHour), parseInt(endMin));

        const formatGoogleDate = (date: Date) => {
            return date.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
        };

        const googleUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(event.title + ' - Opeari')}&dates=${formatGoogleDate(startDate)}/${formatGoogleDate(endDate)}&details=${encodeURIComponent('Care schedule from Opeari')}`;

        window.open(googleUrl, '_blank');
    };

    // ============================================
    // RENDER
    // ============================================
    const days = getDaysInMonth(currentDate);
    const selectedDateEvents = selectedDate ? getEventsForDate(selectedDate) : [];

    return (
        <div className="min-h-screen" style={{ background: HOME_PAGE_BACKGROUND }}>
            {/* Build #22: this page used to render its OWN sticky header
                (back arrow + title + export buttons) under the app
                header — a third header system. The app header owns
                navigation now; exports live in the sidebar card. */}
            <main className="max-w-6xl mx-auto px-4 py-6">
                <div className="flex items-center justify-between gap-3 flex-wrap mb-5">
                    <h1 className="text-xl font-semibold text-[#1E6B4E]" style={{ fontFamily: 'Comfortaa, cursive' }}>
                        My Calendar
                    </h1>
                    {/* Front-end batch 1 (2026-12-02): the create CTA
                        used to live only under the whole month grid —
                        a full scroll away. It sits by the page title
                        now, reachable on arrival. (The needs section
                        below keeps its own header button.) */}
                    <button
                        onClick={() => {
                            setActiveCareNeedToEdit(null);
                            setShowEditNeed(true);
                        }}
                        className="bg-[#8bd7c7] text-[#1E6B4E] hover:bg-[#79c9b8] px-4 py-2 rounded-full text-sm font-semibold transition-colors flex items-center gap-2"
                    >
                        + Create a Care Need
                    </button>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    {/* Calendar — overflow-clip (not -hidden): hidden
                        makes the card a scroll container and the sticky
                        month header below would never dock; clip keeps
                        the rounded corners without a scrolling box. */}
                    <div className={`lg:col-span-2 ${KEEPSAKE_CARD_CLASS} overflow-clip`}>
                        {/* Calendar Header — sticky: on scroll the month
                            row docks under the fixed app header instead
                            of sliding beneath it and slicing in half
                            (Breada's walk, 2026-12-02). The top offset
                            matches the app header's height (64px). */}
                        <div className="p-4 border-b border-[#E8F5F0] flex items-center justify-between sticky top-[64px] z-30 bg-white rounded-t-[24px]">
                            <div className="flex items-center gap-4">
                                <h2 className="text-lg font-semibold text-[#1E6B4E]">
                                    {MONTHS[currentDate.getMonth()]} {currentDate.getFullYear()}
                                </h2>
                                <button
                                    onClick={goToToday}
                                    className="px-3 py-1 text-sm text-[#1E6B4E] hover:bg-[#1E6B4E]/10 rounded-lg transition-colors"
                                >
                                    Today
                                </button>
                            </div>
                            <div className="flex items-center gap-1">
                                <button
                                    onClick={goToPreviousMonth}
                                    className="p-2 hover:bg-[#e8f5f0] rounded-full transition-colors"
                                    aria-label="Previous month"
                                >
                                    <ChevronLeft className="w-5 h-5 text-[#546E5C]" />
                                </button>
                                <button
                                    onClick={goToNextMonth}
                                    className="p-2 hover:bg-[#e8f5f0] rounded-full transition-colors"
                                    aria-label="Next month"
                                >
                                    <ChevronRight className="w-5 h-5 text-[#546E5C]" />
                                </button>
                            </div>
                        </div>

                        {/* Filters */}
                        <div className="px-4 py-3 bg-[#e8f5f0]/50 border-b border-[#E8F5F0] flex items-center gap-x-4 gap-y-2 flex-wrap text-sm">
                            <span className="text-[#546E5C] font-medium">Show:</span>
                            <label className="flexible-checkbox">
                                <input
                                    type="checkbox"
                                    checked={showActive}
                                    onChange={e => setShowActive(e.target.checked)}
                                    className="sr-only"
                                />
                                <span className="checkbox-custom checkbox-custom--covered" />
                                <span className="checkbox-label">Covered</span>
                            </label>
                            <label className="flexible-checkbox">
                                <input
                                    type="checkbox"
                                    checked={showUpcoming}
                                    onChange={e => setShowUpcoming(e.target.checked)}
                                    className="sr-only"
                                />
                                <span className="checkbox-custom checkbox-custom--looking" />
                                <span className="checkbox-label">Looking</span>
                            </label>
                            <label className="flexible-checkbox">
                                <input
                                    type="checkbox"
                                    checked={showPast}
                                    onChange={e => setShowPast(e.target.checked)}
                                    className="sr-only"
                                />
                                <span className="checkbox-custom checkbox-custom--past" />
                                <span className={`checkbox-label ${showPast ? 'text-[#1E6B4E]' : 'text-[#546E5C]'}`}>Past</span>
                            </label>
                        </div>

                        {/* Days of Week Header */}
                        <div className="grid grid-cols-7 border-b border-[#E8F5F0]">
                            {DAYS_OF_WEEK.map(day => (
                                <div key={day} className="p-2 text-center text-sm font-medium text-[#546E5C]">
                                    {day}
                                </div>
                            ))}
                        </div>

                        {/* Calendar Grid */}
                        <div className="grid grid-cols-7">
                            {days.map((date, index) => {
                                if (!date) {
                                    return <div key={`empty-${index}`} className="p-2 min-h-[100px] bg-[#FFFAF5] border-b border-r border-[#E8F5F0]" />;
                                }

                                const dayEvents = getEventsForDate(date);
                                const hasEvents = dayEvents.length > 0;

                                return (
                                    <button
                                        key={date.toISOString()}
                                        onClick={() => setSelectedDate(date)}
                                        className={`p-2 min-h-[100px] border-b border-r border-[#E8F5F0] text-left hover:bg-[#e8f5f0]/60 transition-colors flex flex-col justify-between ${isSelected(date) ? 'bg-[#1E6B4E]/10' : ''
                                            }`}
                                    >
                                        <div className="flex justify-between items-start w-full">
                                            <span className={`inline-flex items-center justify-center w-7 h-7 rounded-full text-sm ${isToday(date)
                                                ? 'bg-[#1E6B4E] text-white font-semibold'
                                                : isSelected(date)
                                                    ? 'bg-[#1E6B4E]/20 text-[#1E6B4E] font-medium'
                                                    : 'text-[#2F3E34]'
                                                }`}>
                                                {date.getDate()}
                                            </span>
                                        </div>

                                        {hasEvents && (
                                            <div className="mt-1 flex flex-wrap gap-1">
                                                {dayEvents.map(event => (
                                                    <div
                                                        key={event.id}
                                                        className="w-2.5 h-2.5 rounded-full"
                                                        style={{ backgroundColor: event.color }}
                                                        title={`${event.title} (${event.startTime}-${event.endTime})`}
                                                    />
                                                ))}
                                            </div>
                                        )}
                                    </button>
                                );
                            })}
                        </div>

                        {/* Legend */}
                        <div className="p-4 border-t border-[#E8F5F0] bg-[#e8f5f0]/50 flex flex-wrap gap-4 text-xs text-[#546E5C]">
                            <div className="flex items-center gap-1.5">
                                <div className="w-2.5 h-2.5 rounded-full bg-[#1E6B4E]" />
                                <span>Covered</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                                <div className="w-2.5 h-2.5 rounded-full bg-[#F8C3B3]" />
                                <span>Looking</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                                <div className="w-2.5 h-2.5 rounded-full bg-[#D1D5DB]" />
                                <span>Past</span>
                            </div>
                        </div>
                    </div>

                    {/* Sidebar - Selected Date Details */}
                    <div className="space-y-4">
                        {/* Selected Date */}
                        <div className={`${KEEPSAKE_CARD_CLASS} p-5`}>
                            <h3 className="font-semibold text-[#1E6B4E] mb-3">
                                {selectedDate
                                    ? selectedDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
                                    : 'Select a date'}
                            </h3>

                            {selectedDate && selectedDateEvents.length === 0 && (
                                <p className="text-[#546E5C] text-sm">No care needs scheduled for this day.</p>
                            )}

                            {selectedDateEvents.length > 0 && (
                                <div className="space-y-3">
                                    {selectedDateEvents.map(event => {
                                        // Build #32: the whole card taps
                                        // through, like every other surface
                                        // that names the same care. A
                                        // booking goes to its care page; a
                                        // request sent TO the viewer goes
                                        // to the job page she already uses;
                                        // her OWN request goes to the
                                        // request itself on /care-needs,
                                        // where she can edit it (a shared
                                        // viewer lands on the read-only
                                        // card there, per builds #28/#29).
                                        const cardTarget = event.sitId
                                            ? `/sits/${event.sitId}`
                                            : event.careNeedId
                                                ? (event.directed ? `/jobs/${event.careNeedId}` : `/care-needs#need-${event.careNeedId}`)
                                                : null;
                                        return (
                                            <div
                                                key={event.id}
                                                onClick={cardTarget ? () => navigate(cardTarget) : undefined}
                                                className={`p-3 rounded-2xl border-l-4 bg-white shadow-[0_6px_20px_rgba(30,107,78,0.10)] border border-[#8BD7C7] ${cardTarget ? 'cursor-pointer hover:shadow-md transition-shadow' : ''}`}
                                                style={{ borderLeftColor: event.color }}
                                            >
                                                <div className="flex justify-between items-start">
                                                    <div>
                                                        <p className="font-bold text-[#1e6b4e] text-sm">{event.title}</p>
                                                        <div className="flex items-center gap-1.5 mt-1 text-xs text-[#546E5C]">
                                                            <Clock className="w-3.5 h-3.5" />
                                                            <span>{formatTime(event.startTime)} - {formatTime(event.endTime)}</span>
                                                        </div>
                                                        {/* The chip reads the SAME
                                                            displayStatus as the day dot
                                                            (build #22) — it used to look
                                                            up the need row, which a
                                                            sitter can't see, and fell
                                                            through to "Looking".
                                                            Build #26: a completed
                                                            booking overrides with
                                                            "Completed" — the word
                                                            Your Bookings uses for
                                                            the same booking. */}
                                                        <div className={`mt-1.5 inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide
                                                            ${event.sitStatus === 'completed' ? 'bg-[#e8f5f0] text-[#546E5C]' :
                                                                event.displayStatus === 'covered' ? 'bg-[#e8f5f0] text-[#17573F]' :
                                                                    event.displayStatus === 'past' ? 'bg-[#e8f5f0] text-[#546E5C]' :
                                                                        'bg-[#FDEEE6] text-[#9A4A2F]'
                                                            }`}>
                                                            {event.sitStatus === 'completed' ? 'Completed' :
                                                                event.displayStatus === 'covered' ? 'Covered' :
                                                                    event.displayStatus === 'past' ? 'Past' :
                                                                        'Looking'}
                                                        </div>
                                                        {event.fromName && (
                                                            <p className="mt-1.5 text-xs text-[#546E5C]">Request from {event.fromName}</p>
                                                        )}
                                                        {event.sitId && (
                                                            <div className="mt-2">
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); navigate(`/sits/${event.sitId}`); }}
                                                                    className="text-xs font-bold text-[#1E6B4E] underline"
                                                                >
                                                                    View care details
                                                                </button>
                                                            </div>
                                                        )}
                                                        {!event.sitId && event.directed && event.careNeedId && (
                                                            <div className="mt-2">
                                                                <button
                                                                    type="button"
                                                                    onClick={(e) => { e.stopPropagation(); navigate(`/jobs/${event.careNeedId}`); }}
                                                                    className="text-xs font-bold text-[#1E6B4E] underline"
                                                                >
                                                                    View request
                                                                </button>
                                                            </div>
                                                        )}
                                                        {!event.sitId && !event.directed && event.careNeedId && (
                                                            <div className="mt-2">
                                                                <span className="text-xs font-bold text-[#1E6B4E] underline">
                                                                    View request
                                                                </span>
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>

                        {/* Care Schedule Summary */}


                        {/* Export Options */}
                        <div className={`${KEEPSAKE_CARD_CLASS} p-5`}>
                            <h3 className="font-semibold text-[#1E6B4E] mb-3">Sync Your Calendar</h3>
                            <p className="text-sm text-[#546E5C] mb-4">
                                Export your care schedule to your favorite calendar app.
                            </p>
                            <div className="space-y-2">
                                <button
                                    onClick={exportToGoogleCalendar}
                                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 border border-[#8BD7C7] rounded-full hover:bg-[#e8f5f0] transition-colors text-[#1E6B4E] font-semibold"
                                >
                                    <ExternalLink className="w-4 h-4" />
                                    Add to Google Calendar
                                </button>
                                <button
                                    onClick={exportToAppleCalendar}
                                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 border border-[#8BD7C7] rounded-full hover:bg-[#e8f5f0] transition-colors text-[#1E6B4E] font-semibold"
                                >
                                    <Download className="w-4 h-4" />
                                    Download for Apple Calendar
                                </button>
                            </div>
                        </div>
                    </div>
                </div>


                {/* Full Width Care Needs Section */}
                <div className={`mt-8 ${KEEPSAKE_CARD_CLASS} overflow-hidden`}>
                    <div className="p-6 border-b border-[#E8F5F0] flex items-center justify-between">
                        <div>
                            <h2 className="text-xl font-bold text-[#1E6B4E]">{careNeeds.length === 0 && (sits.length > 0 || directedNeeds.length > 0) ? 'Your Bookings' : 'Your Care Needs'}</h2>
                            <p className="text-sm text-[#546E5C] mt-1">{careNeeds.length === 0 && (sits.length > 0 || directedNeeds.length > 0) ? 'The care you are booked for, and requests sent to you' : 'Manage your active and upcoming care requests'}</p>
                        </div>
                        <button
                            onClick={() => {
                                setActiveCareNeedToEdit(null);
                                setShowEditNeed(true);
                            }}
                            className="bg-[#8bd7c7] text-[#1E6B4E] hover:bg-[#79c9b8] px-4 py-2 rounded-full text-sm font-semibold transition-colors flex items-center gap-2"
                        >
                            + Create a Care Need
                        </button>
                    </div>

                    <div className="p-6">
                        {isLoading ? (
                            <div className="space-y-4">
                                {[1, 2].map(i => (
                                    <div key={i} className="animate-pulse bg-[#EAF3EE] rounded-2xl h-24 w-full" />
                                ))}
                            </div>
                        ) : careNeeds.length === 0 && (sits.length > 0 || directedNeeds.length > 0) ? (
                            // Build #22: a caregiver owns no care needs
                            // but HAS bookings — the section used to say
                            // "No care needs yet" while the panel above
                            // listed her bookings. Show the bookings.
                            // Build #23: her directed requests belong
                            // here too — they were invisible everywhere
                            // on this page.
                            <div className="space-y-3">
                                {sits.map(sit => (
                                    <button
                                        key={sit.id}
                                        type="button"
                                        onClick={() => navigate(`/sits/${sit.id}`)}
                                        className="w-full text-left p-4 rounded-2xl border border-[#8BD7C7] bg-white shadow-[0_6px_20px_rgba(30,107,78,0.10)] transition-shadow flex items-center justify-between gap-3"
                                    >
                                        <span>
                                            <span className="block font-bold text-[#1e6b4e] text-sm">
                                                {sit.children_names ? `Care for ${sit.children_names}` : 'Childcare'}
                                            </span>
                                            <span className="block text-xs text-[#546E5C] mt-0.5">
                                                {String(sit.sit_date).slice(0, 10)} · {formatTime(sit.start_time || '09:00')} – {formatTime(sit.end_time || '17:00')}
                                            </span>
                                        </span>
                                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${sit.status === 'completed' ? 'bg-[#e8f5f0] text-[#546E5C]' : 'bg-[#e8f5f0] text-[#17573F]'}`}>
                                            {sit.status === 'completed' ? 'Completed' : 'Covered'}
                                        </span>
                                    </button>
                                ))}
                                {directedNeeds.length > 0 && (
                                    <>
                                        <h3 className="text-sm font-bold text-[#1E6B4E] pt-3">Requests from your connections</h3>
                                        {directedNeeds.map(need => {
                                            const covered = sits.some(s => s.care_need_id === need.id);
                                            return (
                                                <button
                                                    key={need.id}
                                                    type="button"
                                                    onClick={() => navigate(`/jobs/${need.id}`)}
                                                    className="w-full text-left p-4 rounded-2xl border border-[#8BD7C7] bg-white shadow-[0_6px_20px_rgba(30,107,78,0.10)] transition-shadow flex items-center justify-between gap-3"
                                                >
                                                    <span>
                                                        <span className="block font-bold text-[#1e6b4e] text-sm">
                                                            {need.title || kindLabel(need)}{directedOwners[need.member_id] ? ` · ${directedOwners[need.member_id]}` : ''}
                                                        </span>
                                                        <span className="block text-xs text-[#546E5C] mt-0.5">
                                                            {need.start_date ? new Date(`${String(need.start_date).slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }) : 'Recurring'} · {formatTime(need.start_time || '09:00')} – {formatTime(need.end_time || '17:00')}
                                                        </span>
                                                    </span>
                                                    <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide ${covered ? 'bg-[#e8f5f0] text-[#17573F]' : 'bg-[#FDEEE6] text-[#9A4A2F]'}`}>
                                                        {covered ? 'Covered' : 'Looking'}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </>
                                )}
                            </div>
                        ) : careNeeds.length === 0 ? (
                            <div className={`text-center py-12 ${PEACH_CARD_CLASS} px-6`}>
                                <div className="w-16 h-16 bg-white rounded-full flex items-center justify-center mx-auto mb-4 shadow-sm">
                                    <CalendarIcon className="w-8 h-8 text-[#1E6B4E]" />
                                </div>
                                <h3 className="text-lg font-semibold text-[#1E6B4E] mb-2">No care needs yet</h3>
                                <p className="text-[#546E5C] mb-6 max-w-sm mx-auto">
                                    Create your first care need to start finding matches and organizing your schedule.
                                </p>
                                <button
                                    onClick={() => {
                                        setActiveCareNeedToEdit(null);
                                        setShowEditNeed(true);
                                    }}
                                    className="bg-[#8bd7c7] text-[#1E6B4E] hover:bg-[#79c9b8] px-6 py-3 rounded-full text-sm font-bold transition-colors shadow-md"
                                >
                                    Create a Care Need
                                </button>
                            </div>
                        ) : (
                            <div className="space-y-4">
                                {careNeeds.map(need => (
                                    <CareNeedCard
                                        key={need.id}
                                        careNeed={need}
                                        onEdit={(need) => {
                                            setActiveCareNeedToEdit(need);
                                            setShowEditNeed(true);
                                        }}
                                        onDelete={deleteCareNeed}
                                        onArchive={archiveCareNeed}
                                    />
                                ))}
                            </div>
                        )}
                    </div>
                </div>

                {/* Edit Modal */}
                {
                    showEditNeed && (
                        <CareNeedForm
                            careNeed={activeCareNeedToEdit}
                            onClose={() => {
                                setShowEditNeed(false);
                                setActiveCareNeedToEdit(null);
                            }}
                            onSave={handleSaveCareNeed}
                        />
                    )
                }
            </main >
        </div >
    );
}
