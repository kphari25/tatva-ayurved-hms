// Every medicine sale bill: what is still due, receiving it, reprinting, and
// cancelling a wrong bill (which puts the stock back).
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Printer, X } from 'lucide-react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { buildMedicineSalePrintHTML } from '../lib/medicineSalePrint';
import { previewIframeStyle } from '../lib/printPreviewSize';
import { formatDateOnly } from '../lib/formatDate';
import { billDue, billPaid, billStatus, formatRupees, isCancelled, pendingCount } from '../lib/payments';
import PaymentsDialog from './PaymentsDialog';
import { canCancelRecords, getCurrentUser } from '../lib/expenses';
import { cancelBill, receiveBillPayment } from '../lib/billing';
import { PayDialog, CancelDialog } from './MoneyDialogs';
import StatusBadge from './StatusBadge';

const MedicineBillsTab = () => {
  const canCancel = canCancelRecords(getCurrentUser());
  const [sales, setSales] = useState(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [onlyDue, setOnlyDue] = useState(false);
  const [limit, setLimit] = useState(100);
  const [paying, setPaying] = useState(null);
  const [viewPayments, setViewPayments] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [printing, setPrinting] = useState(null);
  const printRef = useRef(null);

  useEffect(() => onSnapshot(
    collection(db, 'medicine_sales'),
    (snap) => setSales(snap.docs.map(d => ({ ...d.data(), id: d.id }))),
    (e) => setError('Could not load medicine bills: ' + e.message),
  ), []);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (sales || [])
      .filter(s => !onlyDue || billDue(s) > 0)
      .filter(s => !term || [s.bill_number, s.customer_name, s.mrd_number, s.phone].some(v => String(v || '').toLowerCase().includes(term)))
      .sort((a, b) => String(b.created_at || b.sale_date).localeCompare(String(a.created_at || a.sale_date)));
  }, [sales, search, onlyDue]);
  const totalDue = (sales || []).reduce((sum, s) => sum + billDue(s), 0);

  return (
    <div className="bg-white rounded-xl shadow-md p-6">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search bill no., customer, MRD or phone"
          className="flex-1 min-w-60 px-4 py-2 border border-gray-300 rounded-lg text-gray-900"
        />
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={onlyDue} onChange={(e) => setOnlyDue(e.target.checked)} className="w-4 h-4 accent-teal-600" />
          Only bills with a balance due
        </label>
        <span className="ml-auto text-sm text-gray-600">Total due <strong className="text-red-700">{formatRupees(totalDue)}</strong></span>
      </div>

      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-600 border-b">
              <th className="py-2 pr-3">Date</th>
              <th className="py-2 pr-3">Bill No.</th>
              <th className="py-2 pr-3">Customer</th>
              <th className="py-2 pr-3 text-right">Amount</th>
              <th className="py-2 pr-3 text-right">Due</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2"></th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, limit).map(s => (
              <tr key={s.id} className={`border-b last:border-0 ${isCancelled(s) ? 'text-gray-400' : 'text-gray-900'}`}>
                <td className="py-2 pr-3 whitespace-nowrap">{formatDateOnly(s.sale_date || s.created_at)}</td>
                <td className="py-2 pr-3">{s.bill_number}</td>
                <td className="py-2 pr-3">
                  {s.customer_name}
                  {isCancelled(s) && <div className="text-xs">Cancelled: {s.cancel_reason} ({s.cancelled_by})</div>}
                </td>
                <td className={`py-2 pr-3 text-right font-semibold ${isCancelled(s) ? 'line-through' : ''}`}>{formatRupees(s.total_amount)}</td>
                <td className="py-2 pr-3 text-right">{billDue(s) > 0 ? <span className="text-red-700 font-semibold">{formatRupees(billDue(s))}</span> : '—'}</td>
                <td className="py-2 pr-3"><StatusBadge status={billStatus(s)} /></td>
                <td className="py-2">
                  <div className="flex justify-end gap-2">
                    {billDue(s) > 0 && <button onClick={() => setPaying(s)} className="px-3 py-1 bg-teal-600 text-white rounded hover:bg-teal-700">Receive</button>}
                    {(s.payments || []).length > 0 && (
                      <button onClick={() => setViewPayments(s)} className={`px-3 py-1 border rounded ${pendingCount(s.payments) > 0 ? 'border-amber-500 text-amber-700 hover:bg-amber-50' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}>
                        Payments{pendingCount(s.payments) > 0 ? ` (${pendingCount(s.payments)} to verify)` : ''}
                      </button>
                    )}
                    <button onClick={() => setPrinting(s)} className="px-3 py-1 border border-teal-600 text-teal-700 rounded hover:bg-teal-50">View / Print</button>
                    {canCancel && !isCancelled(s) && <button onClick={() => setCancelling(s)} className="px-3 py-1 border border-red-300 text-red-700 rounded hover:bg-red-50">Cancel bill</button>}
                  </div>
                </td>
              </tr>
            ))}
            {sales && rows.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-gray-500">No medicine bills to show</td></tr>}
            {!sales && !error && <tr><td colSpan={7} className="py-8 text-center text-gray-500">Loading…</td></tr>}
          </tbody>
        </table>
      </div>
      {rows.length > limit && (
        <button onClick={() => setLimit(limit + 100)} className="mt-3 text-sm text-teal-700 font-medium">Show more ({rows.length - limit} older)</button>
      )}

      {viewPayments && (
        <PaymentsDialog kind="medicine_sales" id={viewPayments.id} title={viewPayments.bill_number} onClose={() => setViewPayments(null)} />
      )}
      {paying && (
        <PayDialog
          title={`Receive payment: ${paying.bill_number}`}
          summary={`${paying.customer_name} · bill ${formatRupees(paying.total_amount)}`}
          due={billDue(paying)}
          askReference
          onSave={(payment) => receiveBillPayment('medicine_sales', paying.id, payment)}
          onClose={() => setPaying(null)}
        />
      )}
      {cancelling && (
        <CancelDialog
          title={`Cancel bill ${cancelling.bill_number}`}
          summary={`${cancelling.customer_name} · ${formatRupees(cancelling.total_amount)}. The medicines go back into stock.`}
          refund={billPaid(cancelling)}
          onSave={(details) => cancelBill('medicine_sales', cancelling.id, details)}
          onClose={() => setCancelling(null)}
        />
      )}
      {printing && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col">
            <div className="bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
              <h2 className="text-xl font-bold">Bill {printing.bill_number}</h2>
              <div className="flex items-center gap-2">
                {!isCancelled(printing) && (
                  <button
                    onClick={() => { printRef.current?.contentWindow?.focus(); printRef.current?.contentWindow?.print(); }}
                    className="flex items-center gap-2 px-4 py-2 bg-white text-teal-700 rounded-lg text-sm font-medium"
                  >
                    <Printer className="w-4 h-4" /> Print
                  </button>
                )}
                <button onClick={() => setPrinting(null)} aria-label="Close" className="p-2 rounded hover:bg-teal-700"><X className="w-5 h-5" /></button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-gray-200 p-6 flex justify-center">
              <iframe ref={printRef} title="Medicine bill" srcDoc={buildMedicineSalePrintHTML(printing, 'A4', 'portrait')} className="bg-white shadow-lg" style={previewIframeStyle('A4', 'portrait')} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default MedicineBillsTab;
