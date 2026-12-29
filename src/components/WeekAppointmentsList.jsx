import { toMinutes, durationOf } from '../lib/appointmentDuration';
import { spanLabel, therapistIdsOf } from '../lib/therapyAvailability';

const therapistNamesOf = (apt, therapists) => (apt.therapistNames?.length
  ? apt.therapistNames.join(', ')
  : apt.therapistName || therapistIdsOf(apt).map(id => therapists.find(t => t.id === id)?.name).filter(Boolean).join(', '));

const timeLabel = (apt) => {
  const start = toMinutes(apt.time);
  return start === null ? 'No time set' : spanLabel({ start, end: start + durationOf(apt) });
};

const statusLabel = (status) => {
  const text = (status || 'scheduled').replace(/[-_]/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

// The appointments of several days, one block per day in time order.
// `dayOf` is what useDaysAppointments returns.
const WeekAppointmentsList = ({ dates, dayOf, therapists, statusStyles }) => (
  <div className="divide-y divide-gray-200">
    {dates.map((date, i) => {
      const { appointments, loaded } = dayOf(date);
      const sorted = [...appointments].sort((a, b) => (toMinutes(a.time) ?? Infinity) - (toMinutes(b.time) ?? Infinity));
      const active = appointments.filter(a => a.status !== 'cancelled').length;
      return (
        <section key={date}>
          <h3 className="sticky top-0 flex items-baseline justify-between gap-3 px-6 py-2 bg-gray-50 border-b border-gray-200">
            <span className="font-bold text-gray-800">
              {new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })}
              {i === 0 && <span className="ml-2 text-xs font-semibold text-blue-700">Today</span>}
            </span>
            {loaded && <span className="text-xs text-gray-500">{active} appointment{active === 1 ? '' : 's'}</span>}
          </h3>
          {!loaded ? (
            <p className="px-6 py-3 text-sm text-gray-500">Loading…</p>
          ) : sorted.length === 0 ? (
            <p className="px-6 py-3 text-sm text-gray-400">No appointments</p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {sorted.map(apt => (
                <li key={apt.id} className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-6 py-2 text-sm ${apt.status === 'cancelled' ? 'opacity-50 line-through' : ''}`}>
                  <span className="w-36 shrink-0 font-semibold text-gray-700">{timeLabel(apt)}</span>
                  <span className="font-semibold text-gray-900">{apt.patient}</span>
                  <span className="text-gray-600">{[apt.type, apt.therapy_room].filter(Boolean).join(' · ')}</span>
                  {apt.doctorName && <span className="text-teal-700">{apt.doctorName}</span>}
                  <span className="text-purple-700">{therapistNamesOf(apt, therapists)}</span>
                  <span className={`ml-auto px-2 rounded-full text-xs font-semibold whitespace-nowrap ${statusStyles[apt.status] || statusStyles.scheduled}`}>
                    {statusLabel(apt.status)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      );
    })}
  </div>
);

export default WeekAppointmentsList;
