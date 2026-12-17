// The payments received on one bill or advance: each payment's transaction ID,
// verification status (Pending Verification / Verified / Failed) and proof file.
// Cashiers can attach proof; the accountant and admins verify, mark failed, or
// reverse a payment entered by mistake. Everything is recorded in the Payment Log.
import React, { useEffect, useRef, useState } from 'react';
import { X, Paperclip } from 'lucide-react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { formatDateOnly } from '../lib/formatDate';
import { ADVANCE_MODE, VERIFICATION_LABELS, formatRupees, isCancelled, isReversed, verificationOf } from '../lib/payments';
import { canCancelRecords, getCurrentUser } from '../lib/expenses';
import { attachProofSafely, changeBillPaymentMode, reverseBillPayment, setPaymentVerification } from '../lib/billing';
import { checkProofFile } from '../lib/paymentProof';
import { CancelDialog, ChangeModeDialog } from './MoneyDialogs';

const BADGE = {
  pending: 'bg-amber-100 text-amber-800',
  verified: 'bg-green-100 text-green-800',
  failed: 'bg-red-100 text-red-800',
};

// An advance is a single payment; a bill has a list of them.
const paymentsOf = (kind, record) => (kind === 'advance'
  ? [{ id: record.id, date: record.date, mode: record.mode, amount: record.amount, reference: record.reference, verification: record.verification, verification_note: record.verification_note, proof: record.proof, note: record.note }]
  : record.payments || []);

const PaymentsDialog = ({ kind, id, title, onClose }) => {
  const canManage = canCancelRecords(getCurrentUser());
  const [record, setRecord] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [acting, setActing] = useState(null); // { type: 'fail' | 'reverse' | 'mode', payment }
  const changed = useRef(false);
  const fileInput = useRef(null);
  const proofFor = useRef(null);

  useEffect(() => onSnapshot(
    doc(db, kind === 'advance' ? 'patient_advances' : kind, id),
    (snap) => setRecord(snap.exists() ? { ...snap.data(), id: snap.id } : null),
    (e) => setError('Could not load the payments: ' + e.message),
  ), [kind, id]);

  const close = () => onClose(changed.current);

  const run = async (key, action) => {
    setBusy(key);
    setError('');
    try {
      await action();
      changed.current = true;
    } catch (e) {
      console.error(e);
      setError(e.message);
    } finally {
      setBusy('');
    }
  };

  const pickProof = (payment) => { proofFor.current = payment; fileInput.current?.click(); };
  const onFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const payment = proofFor.current;
    if (!file || !payment) return;
    const problem = checkProofFile(file);
    if (problem) { setError(problem); return; }
    run(`proof-${payment.id}`, () => attachProofSafely(kind, id, payment.id, file, payment.reference));
  };

  const payments = record ? paymentsOf(kind, record) : [];
  const cancelled = record && isCancelled(record);

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white text-gray-900 rounded-xl shadow-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto text-left">
        <div className="bg-teal-600 text-white px-6 py-4 flex items-center justify-between rounded-t-xl">
          <h2 className="text-lg font-bold">Payments{title ? `: ${title}` : ''}</h2>
          <button onClick={close} aria-label="Close" className="p-1 rounded hover:bg-teal-700"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-6">
          {error && <p className="mb-3 text-sm text-red-600 font-semibold">{error}</p>}
          {!record && !error && <p className="text-sm text-gray-500">Loading…</p>}
          <input ref={fileInput} type="file" accept="image/*,application/pdf" className="hidden" onChange={onFile} />
          {record && (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-gray-600 border-b">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Mode / transaction ID</th>
                  <th className="py-2 pr-3 text-right">Amount</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Proof</th>
                  <th className="py-2"></th>
                </tr>
              </thead>
              <tbody>
                {payments.map(p => {
                  const status = verificationOf(p);
                  const reversed = isReversed(p);
                  const fromAdvance = p.mode === ADVANCE_MODE;
                  const live = !reversed && !cancelled;
                  return (
                    <tr key={p.id} className={`border-b last:border-0 align-top ${reversed ? 'text-gray-400' : ''}`}>
                      <td className="py-2 pr-3 whitespace-nowrap">{formatDateOnly(p.date)}</td>
                      <td className="py-2 pr-3">
                        {p.mode}
                        {p.mode_changed && <div className="text-xs text-gray-500">Changed from {p.mode_changed.from}: {p.mode_changed.reason}</div>}
                        {p.reference && <div className="font-mono text-xs break-all">{p.reference}</div>}
                        {p.note && <div className="text-xs text-gray-500">{p.note}</div>}
                        {reversed && <div className="text-xs">Reversed: {p.reverse_reason} ({p.reversed_by})</div>}
                      </td>
                      <td className={`py-2 pr-3 text-right font-semibold ${reversed || status === 'failed' ? 'line-through' : ''}`}>{formatRupees(p.amount)}</td>
                      <td className="py-2 pr-3">
                        {status && !reversed && (
                          <>
                            <span className={`px-2 py-0.5 rounded-full text-xs font-semibold whitespace-nowrap ${BADGE[status]}`}>{VERIFICATION_LABELS[status]}</span>
                            {status === 'failed' && p.verification_note && <div className="text-xs text-gray-500 mt-1">{p.verification_note}</div>}
                          </>
                        )}
                      </td>
                      <td className="py-2 pr-3">
                        {p.proof?.url
                          ? <a href={p.proof.url} target="_blank" rel="noreferrer" className="text-teal-700 underline">View</a>
                          : <span className="text-gray-400">None</span>}
                        {live && !fromAdvance && (
                          <button onClick={() => pickProof(p)} disabled={busy === `proof-${p.id}`} className="ml-2 inline-flex items-center gap-1 text-teal-700 hover:underline disabled:opacity-50">
                            <Paperclip className="w-3 h-3" />{busy === `proof-${p.id}` ? 'Uploading…' : p.proof?.url ? 'Replace' : 'Attach'}
                          </button>
                        )}
                      </td>
                      <td className="py-2">
                        {live && (
                          <div className="flex flex-wrap justify-end gap-2">
                            {canManage && p.reference && status !== 'verified' && (
                              <button onClick={() => run(`v-${p.id}`, () => setPaymentVerification(kind, id, p.id, { status: 'verified' }))} disabled={!!busy}
                                className="px-3 py-1 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50">Verify</button>
                            )}
                            {canManage && p.reference && status !== 'failed' && (
                              <button onClick={() => setActing({ type: 'fail', payment: p })} disabled={!!busy}
                                className="px-3 py-1 border border-red-300 text-red-700 rounded-lg hover:bg-red-50 disabled:opacity-50">Failed</button>
                            )}
                            {canManage && kind !== 'advance' && !fromAdvance && status !== 'failed' && (
                              <button onClick={() => setActing({ type: 'mode', payment: p })} disabled={!!busy}
                                className="px-3 py-1 border border-teal-400 text-teal-700 rounded-lg hover:bg-teal-50 disabled:opacity-50">Change method</button>
                            )}
                            {canManage && kind !== 'advance' && !fromAdvance && (
                              <button onClick={() => setActing({ type: 'reverse', payment: p })} disabled={!!busy}
                                className="px-3 py-1 border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50">Reverse</button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {payments.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-gray-500">No payments recorded</td></tr>}
              </tbody>
            </table>
          )}
          <p className="mt-4 text-xs text-gray-500">
            {canManage
              ? 'Verify a UPI payment once it shows in the bank statement. Mark it Failed if the money never arrived (it then counts as unpaid). Use Change method when a payment was entered with the wrong method (for example Card instead of UPI). Reverse only a payment entered by mistake. To change an amount, reverse it and enter it again.'
              : 'Only an admin or the accountant can verify, fail or reverse a payment. Anyone can attach proof.'}
          </p>
        </div>
      </div>
      {acting?.type === 'fail' && (
        <CancelDialog
          title="Mark payment as failed"
          summary={`${formatRupees(acting.payment.amount)} by UPI, ID ${acting.payment.reference}`}
          explanation="Use this when the money never reached the bank. The payment stays listed but counts as not received, so the amount is due again."
          submitLabel="Mark failed"
          onSave={({ reason }) => setPaymentVerification(kind, id, acting.payment.id, { status: 'failed', note: reason })}
          onClose={(saved) => { setActing(null); if (saved) changed.current = true; }}
        />
      )}
      {acting?.type === 'mode' && (
        <ChangeModeDialog
          title="Change payment method"
          summary={`${formatRupees(acting.payment.amount)} paid on ${formatDateOnly(acting.payment.date)}, now recorded as ${acting.payment.mode}`}
          currentMode={acting.payment.mode}
          onSave={({ mode, reference, reason }) => changeBillPaymentMode(kind, id, acting.payment.id, { mode, reference, reason })}
          onClose={(saved) => { setActing(null); if (saved) changed.current = true; }}
        />
      )}
      {acting?.type === 'reverse' && (
        <CancelDialog
          title="Reverse payment"
          summary={`${formatRupees(acting.payment.amount)} by ${acting.payment.mode} on ${formatDateOnly(acting.payment.date)}`}
          explanation="Use this only for a payment entered by mistake. The amount becomes due again, and its UPI transaction ID (if any) can be entered again. This cannot be undone."
          submitLabel="Reverse payment"
          onSave={({ reason }) => reverseBillPayment(kind, id, acting.payment.id, { reason })}
          onClose={(saved) => { setActing(null); if (saved) changed.current = true; }}
        />
      )}
    </div>
  );
};

export default PaymentsDialog;
