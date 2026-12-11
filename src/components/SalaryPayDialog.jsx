// Paying one payslip: how and when, with a guard against recording a salary
// that was already typed into Expenses by hand.
import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { formatDateOnly } from '../lib/formatDate';
import { formatRupees, live } from '../lib/payments';
import { PAYMENT_MODES } from '../lib/expenses';

const SalaryPayDialog = ({ payslip, today, onSave, onClose }) => {
  const [mode, setMode] = useState('bank');
  const [date, setDate] = useState(today);
  const [alreadyEntered, setAlreadyEntered] = useState(false);
  const [typed, setTyped] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Salaries typed into Expenses by hand since the payroll month began.
  useEffect(() => {
    getDocs(query(collection(db, 'expenses'), where('category', '==', 'salary')))
      .then(snap => setTyped(live(snap.docs.map(d => ({ ...d.data(), id: d.id })))
        .filter(e => !e.payroll_id && String(e.date) >= `${payslip.month}-01`)
        .sort((a, b) => String(b.date).localeCompare(String(a.date)))))
      .catch(e => console.error('Error loading salary expenses:', e));
  }, [payslip.month]);

  const submit = async (e) => {
    e.preventDefault();
    if (!date || date > today) { setError('Choose a date that is not in the future.'); return; }
    setSaving(true);
    setError('');
    try {
      await onSave({ mode, date, alreadyEntered });
      onClose();
    } catch (err) {
      console.error('Error paying salary:', err);
      setError(err.message);
      setSaving(false);
    }
  };

  const inputCls = 'block w-full mt-1 px-3 py-2 border border-gray-300 rounded-lg text-gray-900';

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <form onSubmit={submit} className="bg-white text-gray-900 rounded-xl shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto">
        <div className="bg-green-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
          <h2 className="text-lg font-bold">Pay salary</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded hover:bg-green-700"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-6 space-y-4">
          <p className="text-sm text-gray-600">{payslip.employeeName} · {payslip.month} · <strong>{formatRupees(payslip.netSalary)}</strong></p>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm font-medium text-gray-700">
              Paid by
              <select value={mode} onChange={(e) => setMode(e.target.value)} disabled={alreadyEntered} className={inputCls}>
                {PAYMENT_MODES.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium text-gray-700">
              Date paid
              <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={inputCls} />
            </label>
          </div>
          {typed.length > 0 && (
            <div className="text-sm bg-amber-50 border border-amber-200 rounded-lg p-3">
              <p className="font-semibold text-amber-900">Salary entries already typed into Expenses:</p>
              <ul className="mt-1 max-h-28 overflow-y-auto text-gray-700">
                {typed.map(e => <li key={e.id}>{formatDateOnly(e.date)} · {formatRupees(e.amount)} · {e.vendor || e.description || '—'}</li>)}
              </ul>
            </div>
          )}
          <label className="flex items-start gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={alreadyEntered} onChange={(e) => setAlreadyEntered(e.target.checked)} className="mt-0.5 w-4 h-4 accent-green-600" />
            This salary is already entered in Expenses. Only mark the payslip paid.
          </label>
          {!alreadyEntered && <p className="text-xs text-gray-500">It will be added to Expenses under Salary.</p>}
          {error && <p className="text-sm text-red-600 font-semibold">{error}</p>}
          <div className="flex justify-end gap-3">
            <button type="button" onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50">Close</button>
            <button type="submit" disabled={saving} className="px-5 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50">
              {saving ? 'Saving…' : 'Mark paid'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};

export default SalaryPayDialog;
