import { useEffect, useState } from 'react';
import { Palmtree, Plus, Pencil, Trash2, AlertTriangle } from 'lucide-react';
import { collection, deleteDoc, doc, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { appointmentsToReschedule, saveLeaveRecord, useLeaveData } from '../lib/leave';
import { affectedAppointments, periodText, personOfLeave } from '../lib/leaveRules';
import { localDate } from '../lib/therapyAvailability';
import { LeaveFormModal, RescheduleModal } from './LeaveDialogs';

const STATUS_STYLES = {
  pending: 'bg-yellow-100 text-yellow-700',
  approved: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-700',
};

const LeaveManagement = () => {
  const { leaves, people, loaded, failed } = useLeaveData();
  const [upcoming, setUpcoming] = useState([]);
  const [employee, setEmployee] = useState('');
  const [showPast, setShowPast] = useState(false);
  const [editing, setEditing] = useState(null); // {} for new, a record to edit
  const [notice, setNotice] = useState(null); // { leave, name, appointments }
  const today = localDate();

  // Kept live, so the "to reschedule" counts drop as appointments are moved.
  useEffect(() => onSnapshot(
    query(collection(db, 'appointments'), where('date', '>=', today)),
    (snap) => setUpcoming(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
    (err) => console.error('Error loading appointments:', err),
  ), [today]);

  const nameOf = (leave) => personOfLeave(people, leave)?.name || leave.employeeName || '—';

  const save = async (form) => {
    const saved = await saveLeaveRecord(form, editing?.id);
    setEditing(null);
    try {
      const appointments = await appointmentsToReschedule(saved, people);
      if (appointments.length) setNotice({ leave: saved, name: saved.employeeName, appointments });
    } catch (err) {
      console.error('Error checking appointments for this leave:', err);
      alert('Leave saved, but the appointments could not be checked. Please look in Scheduling.');
    }
  };

  const remove = async (leave) => {
    if (!window.confirm(`Delete ${nameOf(leave)}'s leave (${periodText(leave)})?`)) return;
    try {
      await deleteDoc(doc(db, 'hr_leaves', leave.id));
    } catch (err) {
      console.error('Error deleting leave:', err);
      alert(`Failed to delete: ${err.message}`);
    }
  };

  const chosen = people.find(p => p.id === employee);
  const shown = leaves
    .filter(l => (showPast || l.toDate >= today) && (!chosen || personOfLeave(people, l) === chosen))
    .sort((a, b) => a.fromDate.localeCompare(b.fromDate));

  return (
    <div className="p-6 bg-gray-50 min-h-screen">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div>
          <h2 className="text-2xl font-bold text-gray-900 flex items-center gap-2"><Palmtree className="w-6 h-6 text-teal-600" /> Leave & PTO</h2>
          <p className="text-sm text-gray-500">Bookings warn when the doctor or therapist is on leave.</p>
        </div>
        <button onClick={() => setEditing({})} disabled={!loaded || failed}
          className="flex items-center gap-2 px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-50">
          <Plus className="w-4 h-4" /> Record Leave
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-4 mb-4">
        <select value={employee} onChange={e => setEmployee(e.target.value)} aria-label="Employee"
          className="border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-teal-500">
          <option value="">All employees</option>
          {people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={showPast} onChange={e => setShowPast(e.target.checked)} className="rounded border-gray-300 text-teal-600" />
          Show past leave
        </label>
      </div>

      <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-x-auto">
        {failed ? (
          <p className="text-center py-10 text-red-600">Leave records could not be loaded. Please reload the page.</p>
        ) : !loaded ? (
          <p className="text-center py-10 text-gray-400">Loading…</p>
        ) : !shown.length ? (
          <p className="text-center py-10 text-gray-400">{showPast ? 'No leave records.' : 'No current or upcoming leave.'}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 border-b">
              <tr>
                {['Employee', 'Type', 'Dates', 'Days', 'Reason', 'Status', 'Appointments', ''].map(h => (
                  <th key={h} className="px-4 py-2 text-left text-xs font-semibold text-gray-600 uppercase">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {shown.map(l => {
                const clashes = affectedAppointments(l, upcoming, people, today);
                return (
                  <tr key={l.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 font-medium text-gray-900">{nameOf(l)}</td>
                    <td className="px-4 py-3 text-gray-600">{l.leaveType}</td>
                    <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{periodText(l)}</td>
                    <td className="px-4 py-3 text-gray-600">{l.days || 1}</td>
                    <td className="px-4 py-3 text-gray-500 max-w-[180px] truncate" title={l.reason}>{l.reason || '—'}</td>
                    <td className="px-4 py-3"><span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${STATUS_STYLES[l.status] || 'bg-gray-100 text-gray-600'}`}>{l.status}</span></td>
                    <td className="px-4 py-3">
                      {clashes.length ? (
                        <button onClick={() => setNotice({ leave: l, name: nameOf(l), appointments: clashes })}
                          className="flex items-center gap-1 px-2 py-1 bg-amber-100 text-amber-800 rounded-lg text-xs font-semibold whitespace-nowrap hover:bg-amber-200">
                          <AlertTriangle className="w-3.5 h-3.5" /> {clashes.length} to reschedule
                        </button>
                      ) : <span className="text-gray-400">—</span>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-1">
                        <button onClick={() => setEditing(l)} title="Edit" className="p-1 text-blue-500 hover:bg-blue-50 rounded"><Pencil className="w-4 h-4" /></button>
                        <button onClick={() => remove(l)} title="Delete" className="p-1 text-red-400 hover:bg-red-50 rounded"><Trash2 className="w-4 h-4" /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {editing && <LeaveFormModal people={people} existing={editing.id ? editing : null} onClose={() => setEditing(null)} onSave={save} />}
      {notice && <RescheduleModal {...notice} onClose={() => setNotice(null)} />}
    </div>
  );
};

export default LeaveManagement;
