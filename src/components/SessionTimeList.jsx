import React, { useState } from 'react';
import { Play, Square, RotateCcw } from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { fmtClock, fmtSpan } from '../lib/appointmentDuration';
import { actualTimes, startFields, endFields, undoFields } from '../lib/sessionTimes';

// The day's therapy sessions with their Start / End buttons. The buttons only
// work for today, since they record the current time.
const SessionTimeList = ({ sessions, isToday }) => {
  const [savingId, setSavingId] = useState(null);

  const save = async (id, fields) => {
    try {
      setSavingId(id);
      await updateDoc(doc(db, 'appointments', id), fields);
    } catch (e) {
      console.error('Error saving session time:', e);
      alert('Could not save the session time: ' + e.message);
    } finally {
      setSavingId(null);
    }
  };

  const user = () => JSON.parse(localStorage.getItem('currentUser') || '{}').email || '';
  const now = () => new Date().toISOString();

  const undo = (s) => {
    const what = s.actual_end_at ? 'End' : 'Start';
    if (window.confirm(`Remove the recorded ${what} time for ${s.patient || 'this patient'}?`)) save(s.id, undoFields(s));
  };

  const button = (s, label, Icon, onClick, look) => (
    <button
      type="button"
      onClick={onClick}
      disabled={savingId === s.id}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-semibold disabled:opacity-50 ${look}`}
    >
      <Icon className="w-3.5 h-3.5" /> {label}
    </button>
  );

  return (
    <div className="border-t border-gray-200">
      <h3 className="px-6 pt-4 pb-2 font-bold text-gray-800 text-sm">
        Session times {!isToday && <span className="font-normal text-gray-400">(Start and End are available on the day itself)</span>}
      </h3>
      {sessions.length === 0 ? (
        <p className="px-6 pb-4 text-sm text-gray-400">No sessions with a therapist assigned.</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {sessions.map(s => {
            const { start, end } = actualTimes(s);
            return (
              <li key={s.id} className="px-6 py-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                <div className="w-40 text-gray-500">
                  Booked {fmtClock(s.bookedStart)}
                  <div className="text-xs">for {fmtSpan(s.bookedEnd - s.bookedStart)}</div>
                </div>
                <div className="flex-1 min-w-40">
                  <p className="font-semibold text-gray-900">{s.patient || 'Patient'} <span className="font-normal text-gray-500">{s.type}</span></p>
                  <p className="text-xs text-gray-500">{s.therapistList.join(', ')}</p>
                </div>
                <div className="w-52 text-gray-700">
                  {start === null
                    ? <span className="text-gray-400">Not started</span>
                    : <>Started {fmtClock(start)}{end !== null && <> · Ended {fmtClock(end)} <span className="text-gray-400">({fmtSpan(end - start)})</span></>}</>}
                </div>
                <div className="flex items-center gap-2 w-48 justify-end">
                  {isToday && start === null && button(s, 'Start', Play, () => save(s.id, startFields(now(), user())), 'bg-emerald-600 text-white hover:bg-emerald-700')}
                  {isToday && start !== null && end === null && button(s, 'End', Square, () => save(s.id, endFields(now(), user())), 'bg-orange-600 text-white hover:bg-orange-700')}
                  {isToday && start !== null && button(s, 'Undo', RotateCcw, () => undo(s), 'text-gray-500 hover:bg-gray-100')}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

export default SessionTimeList;
