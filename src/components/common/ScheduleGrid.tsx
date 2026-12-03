import React from 'react';

// Canonical Data Shape:
// Day IDs: mon, tue, wed, thu, fri, sat, sun
// Time IDs: Morning, Afternoon, Evening

// Defensive: normalize any schedule format into the grid's expected shape
const normalizeScheduleForGrid = (schedule: any): Record<string, string[]> => {
  if (!schedule || typeof schedule !== 'object') return {};

  // New format: { days: [...], start_time, end_time }
  if (Array.isArray(schedule.days)) {
    const blocks: string[] = [];
    const startHour = parseInt(schedule.start_time?.split(':')[0] || '9');
    const endHour = parseInt(schedule.end_time?.split(':')[0] || '17');

    if (startHour < 12 && endHour > 6) blocks.push('Morning');
    if (startHour < 17 && endHour > 12) blocks.push('Afternoon');
    if (endHour > 17 || startHour >= 17) blocks.push('Evening');

    const result: Record<string, string[]> = {};
    schedule.days.forEach((day: string) => { result[day] = blocks; });
    return result;
  }

  // Old format: { mon: ["Morning", "Afternoon"], ... } or { mon: { blocks: [...] } }
  const result: Record<string, string[]> = {};
  Object.keys(schedule).forEach(day => {
    const val = schedule[day];
    if (Array.isArray(val)) {
      result[day] = val;
    } else if (val && typeof val === 'object' && Array.isArray(val.blocks)) {
      result[day] = val.blocks;
    }
  });
  return result;
};

interface ScheduleGridProps {
  value: Record<string, any>;
  onChange: (val: Record<string, string[]>) => void;
}

export const ScheduleGrid = ({ value: rawValue, onChange }: ScheduleGridProps) => {
  // Normalize incoming data to guard against format mismatch
  const value = normalizeScheduleForGrid(rawValue);
  // Standard capitalized display names, but we use lowercase keys for storage
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const times = ['Morning', 'Afternoon', 'Evening'];
  // Full day names for the cells' accessible labels (A11Y-L1).
  const fullDay: Record<string, string> = {
    Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday',
    Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday',
  };

  const toggle = (day: string, time: string) => {
    const dayLower = day.toLowerCase();
    const current = value[dayLower] || [];
    const newSchedule = { ...value };

    if (current.includes(time)) {
      newSchedule[dayLower] = current.filter((t: string) => t !== time);
    } else {
      newSchedule[dayLower] = [...current, time];
    }

    // Clean up empty arrays to keep JSON clean (optional, but good practice)
    if (newSchedule[dayLower].length === 0) {
      delete newSchedule[dayLower];
    }

    onChange(newSchedule);
  };

  const QUICK_SELECTS = [
    { label: 'M-F 9-5', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], times: ['Morning', 'Afternoon'] },
    { label: 'Mornings', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], times: ['Morning'] },
    { label: 'Afternoons', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], times: ['Afternoon'] },
    { label: 'Evenings', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], times: ['Evening'] },
    { label: 'Weekends', days: ['Sat', 'Sun'], times: ['Morning', 'Afternoon', 'Evening'] },
  ];

  const handleQuickSelect = (q: any) => {
    const newSchedule = { ...value };
    let isFullySelected = true;

    // Check availability
    for (const d of q.days) {
      const dayLower = d.toLowerCase();
      const currentTimes = newSchedule[dayLower] || [];
      if (q.times.some((t: string) => !currentTimes.includes(t))) {
        isFullySelected = false;
        break;
      }
    }

    // Toggle logic
    for (const d of q.days) {
      const dayLower = d.toLowerCase();
      const currentTimes = newSchedule[dayLower] || [];

      if (isFullySelected) {
        // Remove
        const remaining = currentTimes.filter((t: string) => !q.times.includes(t));
        if (remaining.length > 0) {
          newSchedule[dayLower] = remaining;
        } else {
          delete newSchedule[dayLower];
        }
      } else {
        // Add (Union)
        const combined = [...currentTimes, ...q.times];
        newSchedule[dayLower] = combined.filter((item, index) => combined.indexOf(item) === index);
      }
    }

    onChange(newSchedule);
  };

  const clearAll = () => onChange({});

  return (
    <div className="space-y-4">
      {/* Quick Select Buttons */}
      <div className="flex flex-wrap gap-2">
        {QUICK_SELECTS.map(q => {
          let isSelected = true;
          for (const d of q.days) {
            const dayLower = d.toLowerCase();
            const currentTimes = value[dayLower] || [];
            if (q.times.some((t: string) => !currentTimes.includes(t))) {
              isSelected = false;
              break;
            }
          }

          return (
            <button
              type="button"
              key={q.label}
              onClick={() => handleQuickSelect(q)}
              aria-pressed={isSelected}
              className={`px-4 py-2 border rounded-full text-sm font-bold transition-all 
                                ${isSelected
                  ? 'bg-[#1e6b4e] border-[#1e6b4e] text-white'
                  : 'bg-white border-gray-100 text-opeari-heading hover:bg-[#8bd7c7]/30 hover:border-[#1e6b4e]'
                }`}
            >
              {q.label}
            </button>
          );
        })}
        <button
          type="button"
          onClick={clearAll}
          className="px-4 py-2 bg-[#fffaf5] text-opeari-text-secondary border border-opeari-border rounded-full text-sm font-bold hover:bg-opeari-mint/20 hover:text-opeari-heading transition-all"
        >
          Clear All
        </button>
      </div>

      <div className="border border-gray-200 rounded-xl p-2 md:p-4 bg-white overflow-x-auto">
        {/* A11Y-L1: the grid is a labelled group with instructions
            for assistive tech; every cell carries an accessible
            name and pressed state, selection shows a check mark
            as well as the green fill (not color alone), and the
            time labels use the AA-passing secondary green. */}
        <p id="schedule-grid-help" className="sr-only">
          Select the times you are usually available. Each button toggles one day and time block.
        </p>
        {/* Fixed min-width grid container for horizontal scrolling on mobile */}
        <div
          role="group"
          aria-label="Weekly availability"
          aria-describedby="schedule-grid-help"
          className="min-w-[400px] grid grid-cols-[auto_repeat(7,1fr)] gap-y-2 gap-x-1 text-center text-xs"
        >
          <div />
          {days.map(d => <div key={d} className="font-bold text-opeari-heading py-2">{d}</div>)}

          {times.map(time => (
            <React.Fragment key={time}>
              <div className="text-left font-medium text-[#546E5C] self-center text-[11px] pr-2">{time}</div>
              {days.map(day => {
                const isSel = !!value[day.toLowerCase()]?.includes(time);
                return (
                  <button
                    type="button"
                    key={`${day}-${time}`}
                    onClick={() => toggle(day, time)}
                    aria-label={`${fullDay[day]} ${time}`}
                    aria-pressed={isSel}
                    className={`h-9 rounded-lg border transition-all 
                                            ${isSel
                        ? 'bg-[#d8f5e5] border-opeari-green border-2 shadow-inner'
                        : 'bg-gray-50 border-gray-100 hover:bg-[#e8f5f0] hover:border-opeari-mint'}
                                        `}
                  >
                    {isSel && (
                      <span aria-hidden="true" className="text-[#1E6B4E] font-bold text-sm leading-none">✓</span>
                    )}
                  </button>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>
  );
};

export default ScheduleGrid;