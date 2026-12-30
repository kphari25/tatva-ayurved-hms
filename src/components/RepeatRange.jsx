import { useState } from 'react';
import { Repeat } from 'lucide-react';
import { REPEAT_PATTERNS, WEEKDAYS, repeatDates } from '../lib/repeatDates';
import { MAX_SESSIONS } from '../lib/useSessionPlanner';

const inputClass = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

// Fills the day list from a date range, instead of adding one day at a time.
// `skipDate` is a day already booked (the appointment being edited).
const RepeatRange = ({ startDate, skipDate, dateMin, dateMax, onFill }) => {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [pattern, setPattern] = useState('daily');
  const [weekdays, setWeekdays] = useState([1, 2, 3, 4, 5, 6]);

  const first = from || startDate;
  const limit = skipDate ? MAX_SESSIONS - 1 : MAX_SESSIONS;
  const dates = repeatDates(first, to, { pattern, weekdays, limit: MAX_SESSIONS }).filter(d => d !== skipDate);

  let problem = '';
  if (to && to < first) problem = 'To date is before From date.';
  else if ((dateMin && first < dateMin) || (dateMax && to > dateMax)) problem = 'These dates are outside the booking period.';
  else if (dates.length > limit) problem = `At most ${limit} days can be ${skipDate ? 'added' : 'booked'} at once. Choose a shorter range.`;
  else if (to && !dates.length) problem = 'No days match in this range.';

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="w-full flex items-center justify-center gap-1 px-3 py-2 border border-dashed border-blue-300 text-blue-700 rounded-lg text-sm font-medium hover:bg-blue-50">
        <Repeat className="w-4 h-4" /> Repeat for a date range
      </button>
    );
  }

  return (
    <div className="border border-blue-200 bg-blue-50/50 rounded-lg p-3 space-y-3">
      <p className="text-sm font-semibold text-gray-900">Repeat for a date range</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm text-gray-700">From date
          <input type="date" value={first} min={dateMin} max={dateMax} onChange={(e) => setFrom(e.target.value)} className={inputClass} />
        </label>
        <label className="text-sm text-gray-700">To date
          <input type="date" value={to} min={first || dateMin} max={dateMax} onChange={(e) => setTo(e.target.value)} className={inputClass} />
        </label>
      </div>
      <select aria-label="Repeat pattern" value={pattern} onChange={(e) => setPattern(e.target.value)} className={`${inputClass} bg-white`}>
        {REPEAT_PATTERNS.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
      </select>
      {pattern === 'weekdays' && (
        <div className="flex flex-wrap gap-2">
          {WEEKDAYS.map(([day, label]) => (
            <label key={day} className="flex items-center gap-1 text-sm text-gray-700">
              <input
                type="checkbox"
                checked={weekdays.includes(day)}
                onChange={() => setWeekdays(list => (list.includes(day) ? list.filter(d => d !== day) : [...list, day]))}
              />
              {label}
            </label>
          ))}
        </div>
      )}
      {problem && <p role="alert" className="text-xs text-red-700">{problem}</p>}
      <p className="text-xs text-gray-600">{skipDate
          ? 'Every added day gets the time, therapists and room of this appointment. You can then change or remove any of them.'
          : 'Every day gets the time, therapists and room of the first day. This replaces the days listed above; you can then change or remove any of them.'}</p>
      <div className="flex gap-2">
        <button type="button" onClick={() => setOpen(false)} className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-white">Close</button>
        <button
          type="button"
          disabled={!to || !!problem}
          onClick={() => { onFill(dates); setOpen(false); }}
          className="flex-1 px-3 py-1.5 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
        >
          {to && !problem ? `Fill ${dates.length} day${dates.length === 1 ? '' : 's'}` : 'Fill days'}
        </button>
      </div>
    </div>
  );
};

export default RepeatRange;
