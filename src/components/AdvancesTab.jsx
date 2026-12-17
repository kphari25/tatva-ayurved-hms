// Money patients pay before there is an invoice. It is used up by later
// invoices (Generate Invoice offers it) or refunded.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Printer, X } from 'lucide-react';
import { collection, getDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { formatDateOnly } from '../lib/formatDate';
import { advanceBalance, formatRupees, isCancelled, verificationOf, VERIFICATION_LABELS } from '../lib/payments';
import PaymentsDialog from './PaymentsDialog';
import { canCancelRecords, getCurrentUser } from '../lib/expenses';
import { addAdvance, cancelAdvance, refundAdvance } from '../lib/billing';
import { PayDialog, CancelDialog } from './MoneyDialogs';
import { buildAdvanceReceiptHTML, advanceReceiptNumber } from '../lib/advanceReceiptPrint';
import { previewIframeStyle } from '../lib/printPreviewSize';

const total = (list) => (list || []).reduce((sum, x) => sum + (Number(x.amount) || 0), 0);

const AdvancesTab = ({ patients }) => {
  const canManage = canCancelRecords(getCurrentUser());
  const [advances, setAdvances] = useState(null);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const [search, setSearch] = useState('');
  const [patient, setPatient] = useState(null);
  const [refunding, setRefunding] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [viewing, setViewing] = useState(null);
  const [receipt, setReceipt] = useState(null); // the advance whose receipt is shown for printing
  const receiptRef = useRef(null);

  useEffect(() => onSnapshot(
    collection(db, 'patient_advances'),
    (snap) => setAdvances(snap.docs.map(d => ({ ...d.data(), id: d.id }))),
    (e) => setError('Could not load advances: ' + e.message),
  ), []);

  const rows = useMemo(() => [...(advances || [])].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))), [advances]);
  const held = rows.reduce((sum, a) => sum + advanceBalance(a), 0);

  const matches = useMemo(() => {
    const term = search.trim().toLowerCase();
    return patients
      .filter(p => !term || [`${p.first_name || ''} ${p.last_name || ''}`, p.mrd_number, p.patient_number, p.phone]
        .some(v => String(v || '').toLowerCase().includes(term)))
      .slice(0, 50);
  }, [patients, search]);

  return (
    <div className="bg-white rounded-xl shadow-md p-6">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <button onClick={() => { setSearch(''); setPicking(true); }} className="px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 flex items-center gap-2">
          <Plus className="w-4 h-4" /> Receive advance
        </button>
        <span className="ml-auto text-sm text-gray-600">Advances still held <strong className="text-gray-900">{formatRupees(held)}</strong></span>
      </div>

      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-600 border-b">
              <th className="py-2 pr-3">Date</th>
              <th className="py-2 pr-3">Patient</th>
              <th className="py-2 pr-3">Mode</th>
              <th className="py-2 pr-3 text-right">Received</th>
              <th className="py-2 pr-3 text-right">Used</th>
              <th className="py-2 pr-3 text-right">Refunded</th>
              <th className="py-2 pr-3 text-right">Balance</th>
              <th className="py-2"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map(a => (
              <tr key={a.id} className={`border-b last:border-0 ${isCancelled(a) ? 'text-gray-400' : 'text-gray-900'}`}>
                <td className="py-2 pr-3 whitespace-nowrap">{formatDateOnly(a.date)}</td>
                <td className="py-2 pr-3">
                  {a.patient_name} <span className="text-gray-400">{a.mrd_number}</span>
                  {a.note && <div className="text-xs text-gray-500">{a.note}</div>}
                  {isCancelled(a) && <div className="text-xs">Cancelled: {a.cancel_reason} ({a.cancelled_by})</div>}
                </td>
                <td className="py-2 pr-3">
                  {a.mode}
                  {!isCancelled(a) && verificationOf(a) && (
                    <div className={`text-xs font-semibold ${verificationOf(a) === 'verified' ? 'text-green-700' : verificationOf(a) === 'failed' ? 'text-red-700' : 'text-amber-700'}`}>{VERIFICATION_LABELS[verificationOf(a)]}</div>
                  )}
                </td>
                <td className={`py-2 pr-3 text-right ${isCancelled(a) ? 'line-through' : ''}`}>{formatRupees(a.amount)}</td>
                <td className="py-2 pr-3 text-right">{formatRupees(total(a.applications))}</td>
                <td className="py-2 pr-3 text-right">{formatRupees(total(a.refunds))}</td>
                <td className="py-2 pr-3 text-right font-semibold">{formatRupees(advanceBalance(a))}</td>
                <td className="py-2">
                  <div className="flex justify-end gap-2">
                    {!isCancelled(a) && <button onClick={() => setReceipt(a)} className="inline-flex items-center gap-1 px-3 py-1 border border-teal-600 text-teal-700 rounded hover:bg-teal-50" title="Print the receipt for this advance"><Printer className="w-3.5 h-3.5" />Receipt</button>}
                    {!isCancelled(a) && <button onClick={() => setViewing(a)} className="px-3 py-1 border border-gray-300 rounded hover:bg-gray-50">Payment</button>}
                    {canManage && advanceBalance(a) > 0 && <button onClick={() => setRefunding(a)} className="px-3 py-1 border border-gray-300 rounded hover:bg-gray-50">Refund</button>}
                    {canManage && !isCancelled(a) && !a.applications?.length && !a.refunds?.length && (
                      <button onClick={() => setCancelling(a)} className="px-3 py-1 border border-red-300 text-red-700 rounded hover:bg-red-50">Cancel</button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {advances && rows.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-gray-500">No advances yet</td></tr>}
          </tbody>
        </table>
      </div>

      {viewing && <PaymentsDialog kind="advance" id={viewing.id} title={viewing.patient_name} onClose={() => setViewing(null)} />}
      {picking && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white text-gray-900 rounded-xl shadow-2xl max-w-lg w-full p-6">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-lg font-bold">Advance from which patient?</h2>
              <button onClick={() => setPicking(false)} aria-label="Close" className="p-1 rounded hover:bg-gray-100"><X className="w-5 h-5" /></button>
            </div>
            <input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, MRD number or phone" className="w-full px-4 py-2 border border-gray-300 rounded-lg mb-3" />
            <div className="max-h-80 overflow-y-auto space-y-2">
              {matches.map(p => (
                <button key={p.id} onClick={() => { setPatient(p); setPicking(false); }} className="w-full text-left p-3 border border-gray-200 rounded-lg hover:bg-teal-50">
                  <div className="font-semibold">{p.first_name} {p.last_name}</div>
                  <div className="text-sm text-gray-500">{p.mrd_number || p.patient_number} · {p.phone || 'No phone'}</div>
                </button>
              ))}
              {matches.length === 0 && <p className="text-center text-gray-500 py-4">No patients match</p>}
            </div>
          </div>
        </div>
      )}
      {patient && (
        <PayDialog
          title={`Advance from ${patient.first_name} ${patient.last_name || ''}`}
          submitLabel="Receive advance"
          askReference
          onSave={async (payment) => {
            const ref = await addAdvance({ patient, ...payment });
            // The advance is saved; open its receipt for printing. A failure here must not
            // look like the advance failed, so it is only logged.
            try {
              const snap = await getDoc(ref);
              if (snap.exists()) setReceipt({ ...snap.data(), id: snap.id });
            } catch (e) { console.error('Could not open the advance receipt:', e); }
          }}
          onClose={() => setPatient(null)}
        />
      )}
      {receipt && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-2xl w-full max-h-[92vh] flex flex-col">
            <div className="bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
              <h2 className="text-xl font-bold">Advance receipt {advanceReceiptNumber(receipt)}</h2>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => { receiptRef.current?.contentWindow?.focus(); receiptRef.current?.contentWindow?.print(); }}
                  className="flex items-center gap-2 px-4 py-2 bg-white text-teal-700 rounded-lg text-sm font-medium"
                >
                  <Printer className="w-4 h-4" /> Print
                </button>
                <button onClick={() => setReceipt(null)} aria-label="Close" className="p-2 rounded hover:bg-teal-700"><X className="w-5 h-5" /></button>
              </div>
            </div>
            <div className="flex-1 overflow-auto bg-gray-200 p-6 flex justify-center">
              <iframe ref={receiptRef} title="Advance receipt" srcDoc={buildAdvanceReceiptHTML(receipt)} className="bg-white shadow-lg" style={previewIframeStyle('A5', 'portrait')} />
            </div>
          </div>
        </div>
      )}
      {refunding && (
        <PayDialog
          title={`Refund to ${refunding.patient_name}`}
          due={advanceBalance(refunding)}
          submitLabel="Record refund"
          onSave={(payment) => refundAdvance(refunding.id, payment)}
          onClose={() => setRefunding(null)}
        />
      )}
      {cancelling && (
        <CancelDialog
          title="Cancel advance"
          summary={`${cancelling.patient_name} · ${formatRupees(cancelling.amount)}`}
          onSave={(details) => cancelAdvance(cancelling.id, details)}
          onClose={() => setCancelling(null)}
        />
      )}
    </div>
  );
};

export default AdvancesTab;
