import { useEffect, useState } from 'react';
import { X, Calendar } from 'lucide-react';
import { useDayAppointments, useDaysAppointments } from '../lib/useDayAppointments';
import WeekAppointmentsList from './WeekAppointmentsList';
import { DAY_START, THERAPY_SLOT_STARTS, localDate, spanLabel, therapistIdsOf } from '../lib/therapyAvailability';
import { SESSION_MINUTES, durationOf, toMinutes, fmtClock } from '../lib/appointmentDuration';
import { colorForAppointment } from '../lib/appointmentBuckets';

const NO_ROOM = 'Consultation'; // the row for appointments without a room
const SLOT_WIDTH = 120; // px per session; narrower screens scroll sideways
const LABEL_WIDTH = 110;
const LANE_HEIGHT = 124;
const MIN_BLOCK = 60; // minutes; shorter ones are drawn this wide so they stay readable

const therapistNamesOf = (apt, therapists) => {
  if (apt.therapistNames?.length) return apt.therapistNames.join(', ');
  return apt.therapistName
    || therapistIdsOf(apt).map(id => therapists.find(t => t.id === id)?.name).filter(Boolean).join(', ');
};

const statusLabel = (status) => {
  const text = (status || 'scheduled').replace(/[-_]/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

// Appointments that overlap in time are stacked in separate lanes.
// "7:00–8:00"; the slot headings already say AM or PM.
const shortSpan = ({ start, end }) => `${fmtClock(start).slice(0, -3)}–${fmtClock(end).slice(0, -3)}`;

const toLanes = (items) => {
  const lanes = [];
  [...items].sort((a, b) => a.start - b.start || a.end - b.end).forEach(item => {
    const lane = lanes.find(l => l[l.length - 1].drawnEnd <= item.start);
    if (lane) lane.push(item);
    else lanes.push([item]);
  });
  return lanes;
};

const VIEWS = [['today', 'Today'], ['week', 'Next 7 days']];

// Today and the six days after it.
const weekFrom = (today) => {
  const [y, m, d] = today.split('-').map(Number);
  return Array.from({ length: 7 }, (_, i) => localDate(new Date(y, m - 1, d + i)));
};

// Today's appointments on one left-to-right timeline, a row per therapy room,
// or the next seven days as a list. Clicking anywhere else than the view
// buttons closes it. Stays up to date while open.
const TodayAppointmentsModal = ({ therapists, statusStyles, onClose }) => {
  const today = localDate();
  const { appointments, loaded } = useDayAppointments(today);
  const [view, setView] = useState('today');
  const week = view === 'week' ? weekFrom(today) : [];
  const weekDay = useDaysAppointments(week);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const cancelled = appointments.filter(a => a.status === 'cancelled').length;
  const active = appointments.length - cancelled;

  const timed = [];
  const untimed = [];
  appointments.forEach(apt => {
    const start = toMinutes(apt.time);
    if (start === null) untimed.push(apt);
    else {
      const end = start + durationOf(apt);
      timed.push({ apt, start, end, drawnEnd: Math.max(end, start + MIN_BLOCK) });
    }
  });

  // One column per therapy session slot of the day, with more added on the same
  // spacing if an appointment falls outside them.
  const first = Math.min(0, ...timed.map(i => Math.floor((i.start - DAY_START) / SESSION_MINUTES)));
  const last = Math.max(THERAPY_SLOT_STARTS.length, ...timed.map(i => Math.ceil((i.drawnEnd - DAY_START) / SESSION_MINUTES)));
  const slots = Array.from({ length: last - first }, (_, i) => DAY_START + (first + i) * SESSION_MINUTES);
  const from = slots[0];
  const to = from + slots.length * SESSION_MINUTES;
  const percent = (mins) => `${(mins / (to - from)) * 100}%`;

  const rooms = [...new Set(timed.map(i => i.apt.therapy_room || NO_ROOM))]
    .sort((a, b) => (a === NO_ROOM) - (b === NO_ROOM) || a.localeCompare(b, undefined, { numeric: true }));

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-3 cursor-pointer" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-labelledby="today-title" className="bg-white rounded-xl shadow-2xl w-full max-h-[calc(100vh-1.5rem)] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-6 py-4 bg-blue-600 shrink-0">
          <div>
            <h2 id="today-title" className="text-xl font-bold text-white">{view === 'week' ? 'Appointments for the next 7 days' : "Today's Appointments"}</h2>
            <p className="text-blue-100 text-sm">
              {new Date(`${today}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
              {view === 'week'
                ? ` to ${new Date(`${week[6]}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}`
                : loaded && ` · ${active} appointment${active === 1 ? '' : 's'}${cancelled ? ` · ${cancelled} cancelled` : ''}`}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <div className="flex bg-blue-700 rounded-lg p-0.5" onClick={e => e.stopPropagation()}>
              {VIEWS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={view === id}
                  onClick={() => setView(id)}
                  className={`px-3 py-1.5 rounded-md text-sm font-medium cursor-pointer ${view === id ? 'bg-white text-blue-700' : 'text-blue-100 hover:bg-blue-600'}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <span className="text-blue-100 text-sm">Click anywhere to close</span>
            <button aria-label="Close" className="p-1.5 rounded-lg text-white hover:bg-blue-500">
              <X className="w-6 h-6" />
            </button>
          </div>
        </div>
        <div className="overflow-auto min-h-0">
          {view === 'week' ? (
            <WeekAppointmentsList dates={week} dayOf={weekDay} therapists={therapists} statusStyles={statusStyles} />
          ) : !loaded ? (
            <p className="p-10 text-center text-gray-500">Loading…</p>
          ) : appointments.length === 0 ? (
            <div className="p-10 text-center text-gray-500">
              <Calendar className="w-12 h-12 text-gray-300 mx-auto mb-2" />
              <p>No appointments scheduled for today</p>
            </div>
          ) : (
            <>
              {timed.length > 0 && (
                <div style={{ minWidth: LABEL_WIDTH + slots.length * SLOT_WIDTH }}>
                  <div className="flex sticky top-0 z-20 bg-gray-50 border-b border-gray-200">
                    <div className="sticky left-0 bg-gray-50 shrink-0 border-r border-gray-200" style={{ width: LABEL_WIDTH }} />
                    <div className="flex flex-1">
                      {slots.map(s => (
                        <div key={s} className="flex-1 px-2 py-2 text-sm font-semibold text-gray-600 border-l border-gray-200 first:border-l-0">
                          {fmtClock(s)}
                        </div>
                      ))}
                    </div>
                  </div>
                  {rooms.map(room => {
                    const lanes = toLanes(timed.filter(i => (i.apt.therapy_room || NO_ROOM) === room));
                    return (
                      <div key={room} className="flex border-b border-gray-200">
                        <div className="sticky left-0 z-10 bg-white shrink-0 px-4 py-3 text-sm font-bold text-gray-800 border-r border-gray-200" style={{ width: LABEL_WIDTH }}>
                          {room}
                        </div>
                        <div className="relative flex-1" style={{ height: lanes.length * LANE_HEIGHT }}>
                          {slots.map(s => (
                            <div key={s} className="absolute inset-y-0 border-l border-gray-100" style={{ left: percent(s - from) }} />
                          ))}
                          {lanes.map((lane, laneIndex) => lane.map(({ apt, start, end, drawnEnd }) => {
                            const color = colorForAppointment(apt);
                            const isCancelled = apt.status === 'cancelled';
                            const people = [apt.doctorName, therapistNamesOf(apt, therapists)].filter(Boolean);
                            return (
                              <div
                                key={apt.id}
                                title={[apt.patient, spanLabel({ start, end }), apt.type, ...people, statusLabel(apt.status)].filter(Boolean).join('\n')}
                                className={`absolute rounded-lg border border-gray-200 border-l-4 ${color.border} ${color.bg} px-2 py-1 overflow-hidden text-xs leading-4 ${isCancelled ? 'opacity-50 line-through' : ''}`}
                                style={{ left: percent(start - from), width: `calc(${percent(drawnEnd - start)} - 3px)`, top: laneIndex * LANE_HEIGHT + 4, height: LANE_HEIGHT - 8 }}
                              >
                                <p className={`font-bold truncate ${color.time}`}>{shortSpan({ start, end })}</p>
                                <p className="font-semibold text-gray-900 line-clamp-2 break-words">{apt.patient}</p>
                                {apt.doctorName && <p className="text-teal-700 truncate">{apt.doctorName}</p>}
                                <p className="text-purple-700 truncate">{therapistNamesOf(apt, therapists)}</p>
                                <span className={`inline-block px-1.5 rounded-full font-semibold whitespace-nowrap ${statusStyles[apt.status] || statusStyles.scheduled}`}>
                                  {statusLabel(apt.status)}
                                </span>
                              </div>
                            );
                          }))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
              {untimed.length > 0 && (
                <p className="px-4 py-3 text-sm text-gray-600">
                  <span className="font-bold">No time set:</span> {untimed.map(a => a.patient).join(', ')}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default TodayAppointmentsModal;
