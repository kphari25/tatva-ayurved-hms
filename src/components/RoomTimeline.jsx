import { useState } from 'react';
import { ChevronLeft, ChevronRight, CalendarRange } from 'lucide-react';
import { ROOMS } from '../lib/rooms';
import { addDaysToDateString, formatDateOnly, todayLocalDateStr } from '../lib/formatDate';

const DAYS = 14;
const short = (d) => formatDateOnly(d, { day: 'numeric', month: 'short' });

const describe = (s) => `${s.name} · ${s.kind === 'admitted' ? 'Admitted' : 'Booked'} · ${short(s.from)} to ${s.to ? short(s.to) : '(no end date)'}`;

// Consecutive days held by the same stays become one bar; free days stay separate.
const segmentsFor = (days, stays) => days.reduce((segments, day) => {
  const here = stays.filter(s => s.from <= day && day < s.until);
  const key = here.map(s => s.id).join('|');
  const last = segments[segments.length - 1];
  if (key && last?.key === key) last.length += 1;
  else segments.push({ key, day, length: 1, stays: here });
  return segments;
}, []);

// Rooms down the side, dates across: who is in or booked into each room.
const RoomTimeline = ({ stays, loaded, onOpenPatient, onBook }) => {
  const today = todayLocalDateStr();
  const [start, setStart] = useState(today);
  const days = Array.from({ length: DAYS }, (_, i) => addDaysToDateString(start, i));
  const unassigned = stays.filter(s => !s.roomNumber && s.from <= days[DAYS - 1] && days[0] < s.until);

  const rows = [
    ...ROOMS.map(r => ({ label: `Room ${r.number}`, number: r.number, stays: stays.filter(s => s.roomNumber === r.number) })),
    // A booking without a room still has to be seen; each gets its own line.
    ...unassigned.map(s => ({ label: 'No room yet', number: '', key: s.id, stays: [s] })),
  ];

  const bar = (segment) => {
    const [first] = segment.stays;
    const clash = segment.stays.length > 1;
    const color = clash ? 'bg-red-700 text-white' : first.kind === 'admitted' ? 'bg-red-100 text-red-900 border border-red-300' : 'bg-amber-100 text-amber-900 border border-amber-300';
    return (
      <button
        type="button"
        onClick={() => first.patientId && onOpenPatient(first.patientId)}
        title={segment.stays.map(describe).join('\n')}
        className={`block w-full rounded px-1 py-1.5 text-left font-medium truncate ${color}`}
      >
        {clash ? `${segment.stays.length} bookings` : first.name}
      </button>
    );
  };

  return (
    <div className="bg-white rounded-xl shadow-md overflow-hidden">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b">
        <h2 className="font-bold text-gray-900 flex items-center gap-2"><CalendarRange className="w-5 h-5 text-teal-600" /> Room timeline</h2>
        <span className="flex items-center gap-1 text-xs text-gray-600"><span className="w-3 h-3 rounded-sm bg-red-200" /> Admitted</span>
        <span className="flex items-center gap-1 text-xs text-gray-600"><span className="w-3 h-3 rounded-sm bg-amber-200" /> Booked</span>
        <div className="ml-auto flex items-center gap-1">
          <button type="button" aria-label="Previous week" onClick={() => setStart(addDaysToDateString(start, -7))} className="p-1.5 rounded-lg hover:bg-gray-100"><ChevronLeft className="w-4 h-4" /></button>
          <input type="date" aria-label="Timeline start date" value={start} onChange={(e) => e.target.value && setStart(e.target.value)} className="border border-gray-300 rounded-lg px-2 py-1 text-sm" />
          <button type="button" aria-label="Next week" onClick={() => setStart(addDaysToDateString(start, 7))} className="p-1.5 rounded-lg hover:bg-gray-100"><ChevronRight className="w-4 h-4" /></button>
          {start !== today && <button type="button" onClick={() => setStart(today)} className="text-xs text-teal-700 hover:underline ml-1">Today</button>}
        </div>
      </div>
      {!loaded ? (
        <p className="p-8 text-center text-gray-400">Loading room bookings…</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full table-fixed border-collapse text-xs" style={{ minWidth: '900px' }}>
            <thead>
              <tr className="bg-gray-50">
                <th className="w-24 border border-gray-200 px-2 py-2 text-left font-bold text-gray-700">Room</th>
                {days.map(d => (
                  <th key={d} className={`border border-gray-200 px-0.5 py-1 font-medium ${d === today ? 'bg-blue-100 text-blue-700' : 'text-gray-600'}`}>
                    <div className="font-bold">{short(d)}</div>
                    <div className="font-normal text-gray-400">{new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short' })}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.key || row.number}>
                  <td className="border border-gray-200 px-2 py-1 font-semibold text-gray-800 whitespace-nowrap">{row.label}</td>
                  {segmentsFor(days, row.stays).map(segment => (
                    <td key={segment.day} colSpan={segment.length} className="border border-gray-200 p-0.5 h-10">
                      {segment.key ? bar(segment) : row.number && onBook && segment.day >= today ? (
                        <button
                          type="button"
                          onClick={() => onBook({ room_number: row.number, date: segment.day })}
                          aria-label={`Book room ${row.number} from ${short(segment.day)}`}
                          title={`Free — book room ${row.number} from ${short(segment.day)}`}
                          className="block w-full h-8 rounded text-teal-600 opacity-0 hover:opacity-100 focus:opacity-100 hover:bg-teal-50"
                        >
                          +
                        </button>
                      ) : null}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="px-4 py-2 text-xs text-gray-500 border-t">
        A bar ends the day before checkout, when the room is free again. An admitted patient with no expected stay shows on every later day.
        {onBook ? ' Click a free day to book it.' : ''}
      </p>
    </div>
  );
};

export default RoomTimeline;
