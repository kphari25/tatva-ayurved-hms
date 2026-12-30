import { useState } from 'react';
import { Plus, Trash2, ChevronDown, ChevronUp } from 'lucide-react';
import TherapistMultiSelect, { toggleTherapistInFields } from './TherapistMultiSelect';
import TherapyRoomSelect from './TherapyRoomSelect';
import RepeatRange from './RepeatRange';
import { MAX_SESSIONS, newSession } from '../lib/useSessionPlanner';
import { bookingFor, localDate, roomsFor, sessionProblem, slotOptions } from '../lib/therapyAvailability';
import { fmtClock, toMinutes } from '../lib/appointmentDuration';
import { THERAPY_ROOMS } from '../lib/rooms';
import { stayDays } from '../lib/stays';

const ROOM_NAMES = THERAPY_ROOMS.map(r => r.name);
const inputClass = 'w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500';

const dayLabel = (date) => (date
  ? new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
  : 'No date');

const nextDate = (date) => {
  if (!date) return '';
  const [y, m, d] = date.split('-').map(Number);
  return localDate(new Date(y, m - 1, d + 1));
};

// Free start times for one day; taken ones are greyed out with the reason.
const TimeSlots = ({ options, value, loaded, date, onPick }) => {
  if (!date) return <p className="text-xs text-gray-500">Choose a date to see the free time slots.</p>;
  if (!loaded) return <p className="text-xs text-gray-500">Checking free time slots…</p>;
  if (!options.length) return <p className="text-xs text-gray-500">No time slots to offer for this date — type the time above.</p>;
  const free = options.filter(o => !o.reason).length;
  return (
    <div>
      <p className="text-xs text-gray-600 mb-1">
        <span className="font-semibold text-green-700">{free}</span> of {options.length} time slots free
      </p>
      <div className="grid grid-cols-4 gap-1">
        {options.map(o => {
          const picked = o.time === value;
          return (
            <button
              key={o.time}
              type="button"
              disabled={!!o.reason && !picked}
              title={o.reason || 'Free'}
              aria-pressed={picked}
              onClick={() => onPick(o.time)}
              className={`text-xs rounded border px-1 py-1 ${picked
                ? o.reason ? 'bg-red-600 border-red-600 text-white' : 'bg-blue-600 border-blue-600 text-white'
                : o.reason ? 'bg-gray-100 border-gray-200 text-gray-400 line-through cursor-not-allowed'
                  : 'bg-green-50 border-green-300 text-green-800 hover:bg-green-100'}`}
            >
              {fmtClock(o.start)}
            </button>
          );
        })}
      </div>
    </div>
  );
};

// Date, time, therapists and room for each day of a booking. An IP stay is one
// booking from a date to a date: pass `stay` ({ to, onToChange }) for it. With
// `keepFirst` (editing), day 1 is the saved appointment and can't be removed.
const SessionPlanner = ({ planner, base, therapists, excludeId, original, allowMultiple, dateMin, dateMax, stay, keepFirst }) => {
  const { sessions, setSessions, dayFor } = planner;
  const [openKey, setOpenKey] = useState(() => sessions[0]?.key);
  const several = sessions.length > 1;
  const therapistIds = therapists.map(t => t.id);

  const update = (key, change) => setSessions(list => list.map(s => (s.key === key ? { ...s, ...change(s) } : s)));

  const addDay = () => {
    const latest = sessions.reduce((a, b) => (b.date > a.date ? b : a));
    const added = newSession({ ...sessions[sessions.length - 1], date: nextDate(latest.date) });
    setSessions(list => [...list, added]);
    setOpenKey(added.key);
  };

  const fillDays = (dates) => {
    const added = dates.map(date => newSession({ ...sessions[0], date }));
    setSessions(keepFirst ? [sessions[0], ...added] : added);
    setOpenKey(added[0].key);
  };

  const removeDay = (key) => {
    const rest = sessions.filter(s => s.key !== key);
    setSessions(rest);
    if (openKey === key) setOpenKey(rest[rest.length - 1].key);
  };

  return (
    <div className="space-y-3">
      {sessions.map((session, i) => {
        const day = dayFor(session.date);
        const fields = bookingFor(base, session);
        const open = !several || openKey === session.key;
        const problem = day.loaded && session.time
          ? sessionProblem(base, sessions, i, day.appointments, { excludeId, original })
          : '';
        const minutes = toMinutes(session.time);
        return (
          <div key={session.key} className={several ? `border rounded-lg ${problem ? 'border-red-300' : 'border-gray-200'}` : ''}>
            {several && (
              <div className="flex items-center gap-2 px-3 py-2 bg-gray-50 rounded-t-lg">
                <button type="button" onClick={() => setOpenKey(open ? null : session.key)} aria-expanded={open} className="flex-1 flex items-center gap-2 text-left text-sm">
                  {open ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
                  <span className="font-semibold text-gray-900">{keepFirst && i === 0 ? 'This appointment' : `Day ${i + 1}`}</span>
                  <span className={problem ? 'text-red-600' : 'text-gray-600'}>
                    {dayLabel(session.date)} · {minutes === null ? 'no time yet' : fmtClock(minutes)}
                    {problem ? ' · clash' : ''}
                  </span>
                </button>
                {!(keepFirst && i === 0) && (
                  <button type="button" onClick={() => removeDay(session.key)} title={`Remove day ${i + 1}`} className="p-1 text-red-400 hover:text-red-600 hover:bg-red-50 rounded">
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
            {open && (
              <div className={`space-y-3 ${several ? 'p-3' : ''}`}>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{stay ? 'From Date' : 'Appointment Date'}</label>
                    <input type="date" value={session.date} min={dateMin} max={dateMax} onChange={(e) => update(session.key, () => ({ date: e.target.value }))} className={inputClass} />
                  </div>
                  {stay && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-1">To Date</label>
                      <input type="date" value={stay.to} min={session.date || dateMin} max={dateMax} onChange={(e) => stay.onToChange(e.target.value)} className={inputClass} />
                    </div>
                  )}
                  {stayDays(session.date, stay?.to) > 0 && (
                    <p className="col-span-2 -mt-2 text-xs text-gray-600">{stayDays(session.date, stay.to)} day stay</p>
                  )}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{stay ? 'Arrival Time' : 'Appointment Time'}</label>
                    <input type="time" value={session.time} onChange={(e) => update(session.key, () => ({ time: e.target.value }))} className={inputClass} />
                  </div>
                </div>
                <TimeSlots
                  date={session.date}
                  value={session.time}
                  loaded={day.loaded}
                  options={day.loaded ? slotOptions(base, sessions, i, day.appointments, { therapistIds, roomNames: ROOM_NAMES, excludeId, now: day.now }) : []}
                  onPick={(time) => update(session.key, () => ({ time }))}
                />
                {problem && <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1">{problem}</p>}
                <TherapistMultiSelect
                  therapists={therapists}
                  selectedIds={session.therapistIds}
                  onToggle={(t) => update(session.key, s => toggleTherapistInFields(s, t))}
                  fields={fields}
                  day={day}
                  excludeId={excludeId}
                />
                {roomsFor(fields).length > 0 && (
                  <TherapyRoomSelect fields={fields} day={day} excludeId={excludeId} onChange={(room) => update(session.key, () => ({ therapyRoom: room }))} />
                )}
              </div>
            )}
          </div>
        );
      })}
      {allowMultiple && sessions.length < MAX_SESSIONS && (
        <button type="button" onClick={addDay} className="w-full flex items-center justify-center gap-1 px-3 py-2 border border-dashed border-blue-300 text-blue-700 rounded-lg text-sm font-medium hover:bg-blue-50">
          <Plus className="w-4 h-4" /> Add another day
        </button>
      )}
      {allowMultiple && (
        <RepeatRange startDate={sessions[0]?.date || ''} skipDate={keepFirst ? sessions[0]?.date : ''} dateMin={dateMin} dateMax={dateMax} onFill={fillDays} />
      )}
    </div>
  );
};

export default SessionPlanner;
