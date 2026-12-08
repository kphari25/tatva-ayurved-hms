import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { THERAPY_ROOMS } from '../lib/rooms';
import { useDayAppointments } from '../lib/useDayAppointments';
import { bookingsOf, freeWindows, localDate, minutesOfDay, spanLabel } from '../lib/therapyAvailability';
import { fmtClock } from '../lib/appointmentDuration';

// Hours over which free time is listed.
const DAY_START = 8 * 60;
const DAY_END = 19 * 60;

// The therapy rooms on one day: who has each room when, and when it is free.
const TherapyRoomSchedule = ({ floor }) => {
  const rooms = THERAPY_ROOMS.filter(r => r.floor === floor);
  // null = follow today; otherwise the date picked.
  const [picked, setPicked] = useState(null);
  const today = localDate();
  const date = picked || today;
  const { appointments, loaded, now } = useDayAppointments(date);
  if (rooms.length === 0) return null;

  const isToday = date === today;
  const nowMin = minutesOfDay(now);
  const bookings = bookingsOf(appointments, now);
  const shiftDay = (delta) => {
    const [y, m, d] = date.split('-').map(Number);
    const next = localDate(new Date(y, m - 1, d + delta));
    setPicked(next === today ? null : next);
  };

  return (
    <div className="px-6 pb-6">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h4 className="font-semibold text-gray-700 text-sm">Therapy Rooms</h4>
        <div className="flex items-center gap-1">
          <button onClick={() => shiftDay(-1)} className="p-1 rounded hover:bg-amber-100 text-gray-600" title="Previous day">
            <ChevronLeft className="w-4 h-4" />
          </button>
          <input
            type="date"
            aria-label="Therapy room schedule date"
            value={date}
            onChange={(e) => e.target.value && setPicked(e.target.value === today ? null : e.target.value)}
            className="border border-gray-300 rounded-lg text-sm px-2 py-1 bg-white"
          />
          <button onClick={() => shiftDay(1)} className="p-1 rounded hover:bg-amber-100 text-gray-600" title="Next day">
            <ChevronRight className="w-4 h-4" />
          </button>
          {!isToday && (
            <button onClick={() => setPicked(null)} className="text-xs text-teal-700 hover:underline ml-1">Today</button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {rooms.map(room => {
          const mine = bookings.filter(b => b.therapy_room === room.name);
          const current = isToday ? mine.find(b => b.start <= nowMin && b.end > nowMin) : null;
          // On today only the time still ahead can be reserved; past days have none.
          const from = isToday ? Math.max(DAY_START, nowMin) : date < today ? DAY_END : DAY_START;
          const free = freeWindows(mine, from, DAY_END);
          const badge = !loaded ? ['Loading…', 'bg-gray-400']
            : current ? [`In use until ${fmtClock(current.end)}`, 'bg-red-600']
              : isToday ? ['Free now', 'bg-green-600']
                : mine.length ? [`${mine.length} booking${mine.length > 1 ? 's' : ''}`, 'bg-amber-600']
                  : ['No bookings', 'bg-green-600'];
          return (
            <div key={room.name} className={`rounded-lg border-2 p-4 ${current ? 'border-red-300 bg-red-50' : 'border-green-300 bg-green-50'}`}>
              <div className="flex items-center justify-between gap-2 mb-2">
                <span className="font-bold text-gray-900">{room.name}</span>
                <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full text-white ${badge[1]}`}>{badge[0]}</span>
              </div>
              {loaded && (
                <>
                  {mine.length > 0 && (
                    <ul className="space-y-1 mb-2">
                      {mine.map(b => (
                        <li key={b.id} className={`text-xs rounded px-2 py-1 bg-white border border-gray-200 ${isToday && b.end <= nowMin ? 'opacity-50' : ''}`}>
                          <span className="font-semibold text-gray-900">{spanLabel(b)}</span>
                          <span className="text-gray-700"> · {b.patient || 'Patient'}</span>
                          {b.therapistNames?.length > 0 && <span className="text-purple-600"> · {b.therapistNames.join(', ')}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {date >= today && (
                    <p className="text-xs text-gray-600">
                      <span className="font-semibold text-green-700">Free:</span>{' '}
                      {free.length ? free.map(spanLabel).join(', ') : `nothing left before ${fmtClock(DAY_END)}`}
                    </p>
                  )}
                  {date < today && mine.length === 0 && <p className="text-xs text-gray-500">Nothing was booked</p>}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default TherapyRoomSchedule;
