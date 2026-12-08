import { bookingsOf, localDate, minutesOfDay, overlapping, slotOf, spanLabel, therapistIdsOf } from '../lib/therapyAvailability';
import { fmtClock } from '../lib/appointmentDuration';

// Shared by every "Add/Edit Appointment" form (Dashboard, Scheduling) that
// lets front desk assign up to 3 therapists to one appointment.
export const toggleTherapistInFields = (fields, t, max = 3) => {
  const idx = fields.therapistIds.indexOf(t.id);
  if (idx !== -1) {
    return {
      ...fields,
      therapistIds: fields.therapistIds.filter(id => id !== t.id),
      therapistNames: fields.therapistNames.filter((_, i) => i !== idx),
    };
  }
  if (fields.therapistIds.length >= max) return fields;
  return { ...fields, therapistIds: [...fields.therapistIds, t.id], therapistNames: [...fields.therapistNames, t.name] };
};

const TONES = {
  free: { dot: 'bg-green-500', text: 'text-green-700' },
  busy: { dot: 'bg-orange-500', text: 'text-orange-700' },
};

// Each therapist's status: for the chosen date and time once a time is entered,
// otherwise right now (today) or the day's session count (other days).
const statusFor = (mine, slot, date, now, excludeId) => {
  if (slot) {
    const clash = overlapping(mine, slot.start, slot.end, excludeId)[0];
    return clash
      ? { tone: 'busy', blocked: true, text: `Busy ${spanLabel(clash)}`, title: `With ${clash.patient || 'a patient'}` }
      : { tone: 'free', text: 'Free' };
  }
  const others = mine.filter(b => b.id !== excludeId);
  if (date === localDate(now)) {
    const nowMin = minutesOfDay(now);
    const current = others.find(b => b.start <= nowMin && b.end > nowMin);
    return current ? { tone: 'busy', text: `Busy now until ${fmtClock(current.end)}` } : { tone: 'free', text: 'Free now' };
  }
  return others.length
    ? { tone: 'busy', text: `${others.length} session${others.length > 1 ? 's' : ''} that day` }
    : { tone: 'free', text: 'Free all day' };
};

const TherapistMultiSelect = ({ therapists, selectedIds, onToggle, fields, day, excludeId }) => {
  const slot = slotOf(fields);
  const bookings = bookingsOf(day.appointments, day.now);
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">👤 Therapist(s) <span className="text-gray-400 font-normal">(up to 3)</span></label>
      <div className="border border-gray-300 rounded-lg p-2 max-h-44 overflow-y-auto space-y-1">
        {therapists.length === 0 && <p className="text-xs text-gray-400 px-1 py-0.5">No therapists found</p>}
        {therapists.map(t => {
          const checked = selectedIds.includes(t.id);
          const status = day.loaded
            ? statusFor(bookings.filter(b => therapistIdsOf(b).includes(t.id)), slot, fields.date, day.now, excludeId)
            : null;
          // A therapist already ticked stays clickable so they can be removed.
          const disabled = !checked && (selectedIds.length >= 3 || !!status?.blocked);
          const clash = checked && status?.blocked;
          return (
            <label
              key={t.id}
              title={status?.title}
              className={`flex items-center gap-2 text-sm px-1 py-0.5 rounded ${clash ? 'bg-red-50 text-red-700' : disabled ? 'text-gray-400 bg-gray-100 cursor-not-allowed' : 'text-gray-700'}`}
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={disabled}
                onChange={() => onToggle(t)}
                className="rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-50"
              />
              <span className="flex-1 truncate">{t.name}</span>
              {status && (
                <span className={`flex items-center gap-1 text-xs whitespace-nowrap ${disabled ? 'text-gray-500' : TONES[status.tone].text}`}>
                  <span className={`w-2 h-2 rounded-full ${disabled && status.blocked ? 'bg-gray-400' : TONES[status.tone].dot}`} />
                  {status.text}
                </span>
              )}
            </label>
          );
        })}
      </div>
      {!slot && <p className="text-xs text-gray-500 mt-1">Enter the appointment time to grey out therapists who are busy then.</p>}
    </div>
  );
};

export default TherapistMultiSelect;
