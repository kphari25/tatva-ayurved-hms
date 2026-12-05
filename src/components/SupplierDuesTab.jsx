// Every bill bought on credit that is not fully paid, oldest first, whatever
// its date.
import React, { useCallback, useEffect, useState } from 'react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { formatDateOnly, daysSince } from '../lib/formatDate';
import { expenseDue, expensePaid, formatRupees } from '../lib/payments';
import { categoryLabel, PAYMENT_MODES } from '../lib/expenses';
import { payExpense } from '../lib/billing';
import { PayDialog } from './MoneyDialogs';
import ExpensePaymentsDialog from './ExpensePaymentsDialog';

const SupplierDuesTab = ({ refreshKey, onChanged }) => {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [paying, setPaying] = useState(null);
  const [history, setHistory] = useState(null);

  const load = useCallback(async () => {
    setError('');
    try {
      const snap = await getDocs(query(collection(db, 'expenses'), where('payment_mode', '==', 'credit')));
      setRows(snap.docs
        .map(d => ({ ...d.data(), id: d.id }))
        .filter(e => expenseDue(e) > 0)
        .sort((a, b) => String(a.date).localeCompare(String(b.date))));
    } catch (e) {
      setError('Failed to load the bills to pay: ' + e.message);
    }
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  const total = (rows || []).reduce((sum, e) => sum + expenseDue(e), 0);

  return (
    <div className="bg-white rounded-xl shadow-md p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <p className="text-sm text-gray-600">Purchases and expenses bought on credit. For a bill you have already paid, record the payment with the date you paid it.</p>
        <span className="text-sm text-gray-600">To pay <strong className="text-red-700">{formatRupees(total)}</strong></span>
      </div>
      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-600 border-b">
              <th className="py-2 pr-3">Bill date</th>
              <th className="py-2 pr-3 text-right">Age (days)</th>
              <th className="py-2 pr-3">Supplier / Invoice</th>
              <th className="py-2 pr-3">Category</th>
              <th className="py-2 pr-3 text-right">Amount</th>
              <th className="py-2 pr-3 text-right">Paid</th>
              <th className="py-2 pr-3 text-right">Due</th>
              <th className="py-2"></th>
            </tr>
          </thead>
          <tbody>
            {(rows || []).map(e => (
              <tr key={e.id} className="border-b last:border-0 text-gray-900">
                <td className="py-2 pr-3 whitespace-nowrap">{formatDateOnly(e.date)}</td>
                <td className="py-2 pr-3 text-right">{daysSince(e.date) ?? '—'}</td>
                <td className="py-2 pr-3">{[e.vendor, e.invoice].filter(Boolean).join(' · ') || e.description || '—'}</td>
                <td className="py-2 pr-3">{categoryLabel(e.category)}</td>
                <td className="py-2 pr-3 text-right">{formatRupees(e.amount)}</td>
                <td className="py-2 pr-3 text-right">{formatRupees(expensePaid(e))}</td>
                <td className="py-2 pr-3 text-right font-semibold text-red-700">{formatRupees(expenseDue(e))}</td>
                <td className="py-2 text-right whitespace-nowrap">
                  {e.payments?.length > 0 && (
                    <button onClick={() => setHistory(e)} className="mr-2 px-3 py-1 border border-gray-300 rounded hover:bg-gray-50">Payments</button>
                  )}
                  <button onClick={() => setPaying(e)} className="px-3 py-1 bg-teal-600 text-white rounded hover:bg-teal-700">Pay</button>
                </td>
              </tr>
            ))}
            {rows && rows.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-gray-500">Nothing is waiting to be paid</td></tr>}
            {!rows && !error && <tr><td colSpan={8} className="py-8 text-center text-gray-500">Loading…</td></tr>}
          </tbody>
        </table>
      </div>
      {history && (
        <ExpensePaymentsDialog
          expense={history}
          onClose={(changed) => { setHistory(null); if (changed) { load(); onChanged?.(); } }}
        />
      )}
      {paying && (
        <PayDialog
          title="Record payment"
          summary={`${paying.vendor || categoryLabel(paying.category)} · bill ${formatRupees(paying.amount)} dated ${formatDateOnly(paying.date)}`}
          due={expenseDue(paying)}
          modes={PAYMENT_MODES}
          submitLabel="Record payment"
          onSave={(payment) => payExpense(paying.id, payment)}
          onClose={(saved) => { setPaying(null); if (saved) { load(); onChanged?.(); } }}
        />
      )}
    </div>
  );
};

export default SupplierDuesTab;
