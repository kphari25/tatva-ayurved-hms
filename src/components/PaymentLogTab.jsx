// Read-only trail of every money event: payments received (with the UPI
// transaction ID), advances taken, refunds and cancellations — who, when, how
// much. Entries are written together with the money itself and cannot be
// edited or deleted.
import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { formatRupees } from '../lib/payments';

const ACTIONS = {
  payment_received: 'Payment received',
  advance_received: 'Advance received',
  advance_refunded: 'Advance refunded',
  advance_cancelled: 'Advance cancelled',
  bill_cancelled: 'Bill cancelled',
  payment_verified: 'Payment verified',
  payment_failed: 'Payment failed',
  payment_pending: 'Set to pending',
  payment_reversed: 'Payment reversed',
  payment_mode_changed: 'Method changed',
  proof_attached: 'Proof attached',
};

const fmtDateTime = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};

const PaymentLogTab = () => {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [action, setAction] = useState('all');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const snap = await getDocs(query(collection(db, 'payment_audit_log'), orderBy('at', 'desc'), limit(500)));
      setEntries(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (e) {
      setError('Could not load the payment log: ' + e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const term = search.trim().toLowerCase();
  const visible = entries.filter(e =>
    (action === 'all' || e.action === action) &&
    (!term || [e.patient_name, e.mrd_number, e.bill_number, e.reference, e.by_name, e.by_email]
      .some(v => String(v || '').toLowerCase().includes(term))));

  return (
    <div className="bg-white rounded-xl shadow-md p-6">
      <div className="flex flex-wrap items-end gap-3 mb-4">
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Action</label>
          <select value={action} onChange={(e) => setAction(e.target.value)} className="px-3 py-2 border border-gray-300 rounded-lg text-gray-900">
            <option value="all">All</option>
            {Object.entries(ACTIONS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-gray-600 mb-1">Search</label>
          <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Patient, MRD, bill, transaction ID, user" className="px-3 py-2 border border-gray-300 rounded-lg text-gray-900 w-80 max-w-full" />
        </div>
        <button onClick={load} className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
        <div className="ml-auto text-xs text-gray-500">Latest 500 entries · cannot be edited or deleted</div>
      </div>

      {error && <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{error}</div>}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-600 border-b">
              <th className="py-2 pr-3">When</th>
              <th className="py-2 pr-3">Who</th>
              <th className="py-2 pr-3">Action</th>
              <th className="py-2 pr-3">Patient</th>
              <th className="py-2 pr-3">Bill</th>
              <th className="py-2 pr-3">Mode</th>
              <th className="py-2 pr-3">Transaction ID</th>
              <th className="py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(e => (
              <tr key={e.id} className="border-b last:border-0 align-top">
                <td className="py-2 pr-3 whitespace-nowrap">{fmtDateTime(e.at)}</td>
                <td className="py-2 pr-3">
                  <div className="font-medium">{e.by_name || e.by_email || '—'}</div>
                  {e.by_name && <div className="text-xs text-gray-500">{e.by_email}</div>}
                </td>
                <td className="py-2 pr-3">
                  <span className="px-2 py-0.5 rounded-full text-xs font-semibold bg-gray-100 text-gray-800">{ACTIONS[e.action] || e.action}</span>
                  {e.reason && <div className="text-xs text-gray-500 mt-1">{e.reason}</div>}
                </td>
                <td className="py-2 pr-3">{e.patient_name || '—'} <span className="text-gray-400">{e.mrd_number}</span></td>
                <td className="py-2 pr-3 whitespace-nowrap">{e.bill_number || (e.bill_kind === 'advance' ? 'Advance' : '—')}</td>
                <td className="py-2 pr-3">{e.previous_mode ? `${e.previous_mode} → ${e.mode}` : (e.mode || e.refund_mode || '—')}</td>
                <td className="py-2 pr-3 font-mono text-xs">{e.reference || '—'}</td>
                <td className="py-2 text-right font-semibold">{formatRupees(e.amount)}</td>
              </tr>
            ))}
            {!loading && visible.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-gray-500">No entries yet</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default PaymentLogTab;
