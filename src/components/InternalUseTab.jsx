// Every Internal Use bill: what was taken for the clinic's own use, viewing or
// reprinting it, and cancelling a wrong one (which puts the stock back).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Printer, X } from 'lucide-react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { formatDateOnly } from '../lib/formatDate';
import { formatRupees, isCancelled, live } from '../lib/payments';
import { canCancelRecords, getCurrentUser } from '../lib/expenses';
import { previewIframeStyle } from '../lib/printPreviewSize';
import { INTERNAL_USE_LABEL, cancelInternalUse, itemsTotal } from '../lib/internalUse';
import { buildInternalUsePrintHTML } from '../lib/internalUsePrint';
import { CancelDialog } from './MoneyDialogs';

const InternalUseTab = () => {
  const canCancel = canCancelRecords(getCurrentUser());
  const [bills, setBills] = useState(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(100);
  const [cancelling, setCancelling] = useState(null);
  const [printing, setPrinting] = useState(null);
  const printRef = useRef(null);

  useEffect(() => onSnapshot(
    collection(db, 'internal_use_bills'),
    (snap) => setBills(snap.docs.map(d => ({ ...d.data(), id: d.id }))),
    (e) => setError('Could not load Internal Use bills: ' + e.message),
  ), []);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (bills || [])
      .filter(b => !term || [b.bill_number, b.used_for, b.taken_by, ...(b.items || []).map(i => i.name)].some(v => String(v || '').toLowerCase().includes(term)))
      .sort((a, b) => String(b.created_at || b.date).localeCompare(String(a.created_at || a.date)));
  }, [bills, search]);
  const total = live(bills || []).reduce((sum, b) => sum + itemsTotal(b.items), 0);

  return (
    <div className="bg-white rounded-xl shadow-md p-6">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search number, used for, taken by or medicine"
          className="flex-1 min-w-60 px-4 py-2 border border-gray-300 rounded-lg text-gray-900"
        />
        <span className="ml-auto text-sm text-gray-600">Total used (at MRP) <strong className="text-gray-900">{formatRupees(total)}</strong></span>
      </div>

      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-600 border-b">
              <th className="py-2 pr-3">Date</th>
              <th className="py-2 pr-3">No.</th>
              <th className="py-2 pr-3">Used for</th>
              <th className="py-2 pr-3">Taken by</th>
              <th className="py-2 pr-3">Medicines</th>
              <th className="py-2 pr-3 text-right">Value (MRP)</th>
              <th className="py-2"></th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map(b => (
              <tr key={b.id} className={`border-b last:border-0 ${isCancelled(b) ? 'text-gray-400' : 'text-gray-900'}`}>
                <td className="py-2 pr-3 whitespace-nowrap">{formatDateOnly(b.date || b.created_at)}</td>
                <td className="py-2 pr-3">{b.bill_number}</td>
                <td className="py-2 pr-3">{b.used_for || '—'}</td>
                <td className="py-2 pr-3">
                  {b.taken_by || '—'}
                  {isCancelled(b) && <div className="text-xs">Cancelled: {b.cancel_reason} ({b.cancelled_by})</div>}
                </td>
                <td className="py-2 pr-3">{(b.items || []).map(i => `${i.name} ×${i.quantity}`).join(', ')}</td>
                <td className={`py-2 pr-3 text-right font-semibold ${isCancelled(b) ? 'line-through' : ''}`}>{formatRupees(itemsTotal(b.items))}</td>
                <td className="py-2">
                  <div className="flex justify-end gap-2">
                    <button onClick={() => setPrinting(b)} className="px-3 py-1 border border-teal-600 text-teal-700 rounded hover:bg-teal-50 whitespace-nowrap">View / Print</button>
                    {canCancel && !isCancelled(b) && <button onClick={() => setCancelling(b)} className="px-3 py-1 border border-red-300 text-red-700 rounded hover:bg-red-50">Cancel</button>}
                  </div>
                </td>
              </tr>
            ))}
            {bills && rows.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-gray-500">No {INTERNAL_USE_LABEL} bills to show</td></tr>}
            {!bills && !error && <tr><td colSpan={7} className="py-8 text-center text-gray-500">Loading…</td></tr>}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <button onClick={() => setLimit(limit + 100)} className="mt-3 text-sm text-teal-700 font-medium">Show more ({rows.length - limit} older)</button>
      )}

      {cancelling && (
        <CancelDialog
          title={`Cancel ${cancelling.bill_number}`}
          summary={`${cancelling.used_for || INTERNAL_USE_LABEL} · ${formatRupees(itemsTotal(cancelling.items))}. The medicines go back into stock.`}
          onSave={({ reason }) => cancelInternalUse(cancelling.id, reason)}
          onClose={() => setCancelling(null)}
        />
      )}
      {printing && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col">
            <div className="bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
              <h2 className="text-xl font-bold">{INTERNAL_USE_LABEL} {printing.bill_number}</h2>
              <div className="flex items-center gap-2">
                {!isCancelled(printing) && (
                  <button onClick={() => { printRef.current?.contentWindow?.focus(); printRef.current?.contentWindow?.print(); }} className="flex items-center gap-2 px-4 py-2 bg-white text-teal-700 rounded-lg text-sm font-medium">
                    <Printer className="w-4 h-4" /> Print
                  </button>
                )}
                <button onClick={() => setPrinting(null)} aria-label="Close" className="p-2 rounded hover:bg-teal-700"><X className="w-5 h-5" /></button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-gray-200 p-6 flex justify-center">
              <iframe ref={printRef} title="Internal use bill" srcDoc={buildInternalUsePrintHTML(printing)} className="bg-white shadow-lg" style={previewIframeStyle('A4', 'portrait')} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default InternalUseTab;
