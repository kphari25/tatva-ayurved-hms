import { useState } from 'react';
import { X, AlertTriangle } from 'lucide-react';
import { LEAVE_TYPES } from '../lib/leave';
import { personOfLeave, periodText } from '../lib/leaveRules';
import { localDate } from '../lib/therapyAvailability';
import { fmtClock, toMinutes } from '../lib/appointmentDuration';

const inputClass = 'w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500';
const labelClass = 'block text-xs font-semibold text-gray-600 mb-1';

const daysBetween = (from, to) => Math.round((new Date(to) - new Date(from)) / 86400000) + 1;

export const LeaveFormModal = ({ people, existing, onClose, onSave }) => {
  const [form, setForm] = useState(() => existing || {
    employeeId: '', leaveType: '', fromDate: localDate(), toDate: localDate(), reason: '', status: 'approved',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const person = personOfLeave(people, form);
  const days = form.fromDate && form.toDate ? daysBetween(form.fromDate, form.toDate) : 0;
  const set = (change) => setForm(f => ({ ...f, ...change }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!person || !form.leaveType || !form.fromDate || !form.toDate) { setError('Employee, leave type and both dates are required.'); return; }
    if (days < 1) { setError('The To date is before the From date.'); return; }
    setSaving(true);
    try {
      await onSave({ ...form, employeeId: person.id, employeeName: person.name, days });
    } catch (err) {
      console.error('Error saving leave:', err);
      setError(`Failed to save: ${err.message}`);
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
      <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-[calc(100vh-2rem)] overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b">
          <h3 className="text-lg font-bold text-gray-900">{existing ? 'Edit Leave' : 'Record Leave'}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-6 space-y-4">
          {error && <div role="alert" className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-3 py-2">{error}</div>}
          <label className="block">
            <span className={labelClass}>Employee</span>
            <select value={person?.id || ''} onChange={e => set({ employeeId: e.target.value, employeeName: '' })} className={inputClass}>
              <option value="">Select employee…</option>
              {people.filter(p => p.active || p === person).map(p => (
                <option key={p.id} value={p.id}>{p.name}{p.role ? ` (${p.role})` : ''}</option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className={labelClass}>Leave Type</span>
            <select value={form.leaveType} onChange={e => set({ leaveType: e.target.value })} className={inputClass}>
              <option value="">Select type…</option>
              {LEAVE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className={labelClass}>From Date</span>
              <input type="date" value={form.fromDate} className={inputClass}
                onChange={e => set({ fromDate: e.target.value, ...(form.toDate < e.target.value ? { toDate: e.target.value } : {}) })} />
            </label>
            <label className="block">
              <span className={labelClass}>To Date</span>
              <input type="date" value={form.toDate} min={form.fromDate} onChange={e => set({ toDate: e.target.value })} className={inputClass} />
            </label>
          </div>
          {days > 0 && <p className="text-sm text-teal-700 font-semibold">{days} day{days > 1 ? 's' : ''} of leave</p>}
          <label className="block">
            <span className={labelClass}>Reason</span>
            <input type="text" value={form.reason || ''} onChange={e => set({ reason: e.target.value })} className={inputClass} />
          </label>
          <label className="block">
            <span className={labelClass}>Status</span>
            <select value={form.status} onChange={e => set({ status: e.target.value })} className={inputClass}>
              <option value="approved">Approved</option>
              <option value="pending">Pending</option>
              <option value="rejected">Rejected</option>
            </select>
          </label>
          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 border border-gray-300 text-gray-700 rounded-lg text-sm font-semibold">Cancel</button>
            <button type="submit" disabled={saving} className="px-4 py-2 bg-teal-600 text-white rounded-lg text-sm font-semibold hover:bg-teal-700 disabled:opacity-50">
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};

// Shown after saving leave, and from the Leave tab's "to reschedule" count.
export const RescheduleModal = ({ leave, name, appointments, onClose }) => (
  <div className="fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4">
    <div role="alertdialog" aria-label="Appointments to reschedule" className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[calc(100vh-2rem)] flex flex-col">
      <div className="flex items-start gap-3 px-6 py-4 border-b bg-amber-50 rounded-t-xl">
        <AlertTriangle className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
        <div>
          <h3 className="font-bold text-gray-900">
            {name} has {appointments.length} upcoming appointment{appointments.length > 1 ? 's' : ''} to reschedule
          </h3>
          <p className="text-sm text-gray-600">{leave.status === 'pending' ? 'PTO requested' : 'On PTO'}: {periodText(leave)}</p>
        </div>
      </div>
      <ul className="overflow-y-auto min-h-0 divide-y divide-gray-100 px-6">
        {appointments.map(a => {
          const minutes = toMinutes(a.time);
          const phone = a.phone || a.patient_phone;
          return (
            <li key={a.id} className="py-3 text-sm">
              <p className="font-semibold text-gray-900">{a.patient || a.patient_name || 'Patient'}{phone ? <span className="font-normal text-gray-500"> · {phone}</span> : null}</p>
              <p className="text-gray-600">{periodText({ fromDate: a.date })} · {minutes === null ? 'no time' : fmtClock(minutes)}{a.type ? ` · ${a.type}` : ''}</p>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between gap-3 px-6 py-4 border-t">
        <p className="text-xs text-gray-500">Move or reassign these in Scheduling.</p>
        <button type="button" onClick={onClose} className="px-4 py-2 bg-teal-600 text-white rounded-lg text-sm font-semibold hover:bg-teal-700">OK</button>
      </div>
    </div>
  </div>
);
