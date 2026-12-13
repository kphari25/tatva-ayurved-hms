import { useEffect } from 'react';
import { X, Calendar } from 'lucide-react';
import { useDayAppointments } from '../lib/useDayAppointments';
import { localDate, spanLabel, therapistIdsOf } from '../lib/therapyAvailability';
import { durationOf, toMinutes } from '../lib/appointmentDuration';
import { colorForAppointment } from '../lib/appointmentBuckets';
import { doctorWithDesignation } from '../lib/doctors';

const timeLabel = (apt) => {
  const start = toMinutes(apt.time);
  return start === null ? 'No time' : spanLabel({ start, end: start + durationOf(apt) });
};

const therapistNamesOf = (apt, therapists) => {
  if (apt.therapistNames?.length) return apt.therapistNames.join(', ');
  return apt.therapistName
    || therapistIdsOf(apt).map(id => therapists.find(t => t.id === id)?.name).filter(Boolean).join(', ');
};

const statusLabel = (status) => {
  const text = (status || 'scheduled').replace(/[-_]/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

// Today's appointments in one large, easy-to-read list, earliest first. Stays
// up to date while open.
const TodayAppointmentsModal = ({ therapists, doctors, statusStyles, onClose }) => {
  const today = localDate();
  const { appointments, loaded } = useDayAppointments(today);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const rows = [...appointments].sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  const cancelled = rows.filter(a => a.status === 'cancelled').length;
  const active = rows.length - cancelled;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="today-title" className="bg-white rounded-xl shadow-2xl w-full max-w-6xl max-h-[calc(100vh-2rem)] flex flex-col overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-4 px-6 py-4 bg-blue-600 shrink-0">
          <div>
            <h2 id="today-title" className="text-xl font-bold text-white">Today's Appointments</h2>
            <p className="text-blue-100 text-sm">
              {new Date(`${today}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              {loaded && ` · ${active} appointment${active === 1 ? '' : 's'}${cancelled ? ` · ${cancelled} cancelled` : ''}`}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="p-1.5 rounded-lg text-white hover:bg-blue-500">
            <X className="w-6 h-6" />
          </button>
        </div>
        <div className="overflow-auto min-h-0">
          {!loaded ? (
            <p className="p-10 text-center text-gray-500">Loading…</p>
          ) : rows.length === 0 ? (
            <div className="p-10 text-center text-gray-500">
              <Calendar className="w-12 h-12 text-gray-300 mx-auto mb-2" />
              <p>No appointments scheduled for today</p>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-gray-50 sticky top-0">
                <tr className="text-left text-gray-500">
                  {['Time', 'Patient', 'Type', 'Doctor', 'Therapist', 'Therapy Room', 'Status'].map(h => (
                    <th key={h} className="px-4 py-3 font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(apt => (
                  <tr key={apt.id} className={`border-t border-gray-100 ${apt.status === 'cancelled' ? 'opacity-50 line-through' : 'even:bg-gray-50/60'}`}>
                    <td className={`px-4 py-3 font-bold whitespace-nowrap border-l-4 ${colorForAppointment(apt).border}`}>{timeLabel(apt)}</td>
                    <td className="px-4 py-3 font-semibold text-gray-900">{apt.patient}</td>
                    <td className="px-4 py-3 text-gray-600">{apt.type || '—'}</td>
                    <td className="px-4 py-3 text-gray-600">{apt.doctorName ? doctorWithDesignation(doctors, apt.doctorName) : '—'}</td>
                    <td className="px-4 py-3 text-gray-600">{therapistNamesOf(apt, therapists) || '—'}</td>
                    <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{apt.therapy_room || '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${statusStyles[apt.status] || statusStyles.scheduled}`}>
                        {statusLabel(apt.status)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};

export default TodayAppointmentsModal;
