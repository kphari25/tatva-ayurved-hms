// The two small windows every money screen uses: recording a payment, and
// cancelling a record with a reason.
import React, { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { RECEIPT_MODES, checkAmount, formatRupees } from '../lib/payments';
import { checkReference, needsReference } from '../lib/paymentReference';
import { checkProofFile } from '../lib/paymentProof';
import { todayLocalDateStr } from '../lib/formatDate';

const inputCls = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-gray-900';
const RECEIPT_OPTIONS = RECEIPT_MODES.map(m => ({ value: m, label: m }));

const Shell = ({ title, color, onClose, onSubmit, saving, submitLabel, error, children }) => (
  <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[60] p-4">
    <form
      onSubmit={(e) => { e.preventDefault(); onSubmit(); }}
      className="bg-white text-gray-900 rounded-xl shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto text-left"
    >
      <div className={`${color} text-white px-6 py-4 flex items-center justify-between rounded-t-xl`}>
        <h2 className="text-lg font-bold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded hover:bg-black/20"><X className="w-5 h-5" /></button>
      </div>
      <div className="p-6 space-y-4">
        {children}
        {error && <p className="text-sm text-red-600 font-semibold">{error}</p>}
        <div className="flex justify-end gap-3 pt-1">
          <button type="button" onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50">Close</button>
          <button type="submit" disabled={saving} className={`px-5 py-2 ${color} text-white rounded-lg disabled:opacity-50`}>
            {saving ? 'Saving…' : submitLabel}
          </button>
        </div>
      </div>
    </form>
  </div>
);

const Field = ({ label, children }) => (
  <label className="block text-sm font-medium text-gray-700">
    {label}
    <div className="mt-1">{children}</div>
  </label>
);

// Runs a save, keeping the window open with the reason if it fails.
const useSubmit = (onClose) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const busy = useRef(false);
  const run = async (action) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      await action();
      onClose(true);
    } catch (e) {
      console.error(e);
      setError(e.message);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  return { saving, error, setError, run };
};

// Correcting how a payment was made. onSave gets { mode, reference, reason }; the
// transaction ID is asked for only when the new method is UPI.
export const ChangeModeDialog = ({ title, summary, currentMode, onSave, onClose }) => {
  const modes = RECEIPT_MODES.filter(m => m !== currentMode);
  const [mode, setMode] = useState(modes.includes('UPI') ? 'UPI' : modes[0]);
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const { saving, error, setError, run } = useSubmit(onClose);
  const wantsReference = needsReference(mode);

  const submit = () => {
    if (wantsReference) {
      const checkedRef = checkReference(reference);
      if (checkedRef.error) return setError(checkedRef.error);
      return run(() => onSave({ mode, reference: checkedRef.reference, reason: reason || 'Entered with the wrong method' }));
    }
    return run(() => onSave({ mode, reference: '', reason: reason || 'Entered with the wrong method' }));
  };

  return (
    <Shell title={title} color="bg-teal-600" onClose={() => onClose(false)} onSubmit={submit} saving={saving} submitLabel="Change method" error={error}>
      {summary && <p className="text-sm text-gray-600">{summary}</p>}
      <Field label="Actually paid by">
        <select value={mode} onChange={(e) => { setMode(e.target.value); setError(''); }} className={inputCls}>
          {modes.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
      </Field>
      {wantsReference && (
        <Field label="UPI transaction ID">
          <input type="text" value={reference} onChange={(e) => { setReference(e.target.value); setError(''); }} className={inputCls} placeholder="12-digit UTR / transaction ID" autoComplete="off" />
        </Field>
      )}
      <Field label="Reason (optional)">
        <input type="text" value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="Entered with the wrong method" />
      </Field>
      <p className="text-xs text-gray-500">The amount and date stay the same. The change is kept in the Payment Log{wantsReference ? ', and the UPI payment goes to Pending Verification' : ''}.</p>
    </Shell>
  );
};

// `due` is both the suggested and the largest amount; leave it undefined for no
// limit (a new advance). onSave gets { amount, mode, date, note } and, for money
// received (`askReference`), the bank's transaction ID when the mode is UPI.
export const PayDialog = ({ title, summary, due, modes = RECEIPT_OPTIONS, submitLabel = 'Save', askReference = false, defaultAmount, onSave, onClose }) => {
  const [form, setForm] = useState({ amount: due ?? defaultAmount ?? '', mode: modes[0].value, date: todayLocalDateStr(), note: '', reference: '' });
  const wantsReference = askReference && needsReference(form.mode);
  const [proofFile, setProofFile] = useState(null);
  const { saving, error, setError, run } = useSubmit(onClose);
  const set = (key) => (e) => setForm(prev => ({ ...prev, [key]: e.target.value }));

  const submit = () => {
    const result = checkAmount(form.amount, due ?? Number.MAX_SAFE_INTEGER);
    if (result.error) return setError(result.error);
    if (!form.date) return setError('Choose the date.');
    if (form.date > todayLocalDateStr()) return setError('The date cannot be in the future.');
    if (wantsReference) {
      const checkedRef = checkReference(form.reference);
      if (checkedRef.error) return setError(checkedRef.error);
      const proofProblem = checkProofFile(proofFile);
      if (proofProblem) return setError(proofProblem);
      return run(() => onSave({ ...form, amount: result.amount, reference: checkedRef.reference, proofFile }));
    }
    return run(() => onSave({ ...form, amount: result.amount, reference: '' }));
  };

  return (
    <Shell title={title} color="bg-teal-600" onClose={() => onClose(false)} onSubmit={submit} saving={saving} submitLabel={submitLabel} error={error}>
      {summary && <p className="text-sm text-gray-600">{summary}</p>}
      <Field label={due === undefined ? 'Amount (₹)' : `Amount (₹), up to ${formatRupees(due)}`}>
        <input type="number" min="0" step="0.01" value={form.amount} onChange={set('amount')} className={inputCls} autoFocus />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Mode">
          <select value={form.mode} onChange={set('mode')} className={inputCls}>
            {modes.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </Field>
        <Field label="Date">
          <input type="date" value={form.date} max={todayLocalDateStr()} onChange={set('date')} className={inputCls} />
        </Field>
      </div>
      {wantsReference && (
        <Field label="UPI transaction ID (required)">
          <input type="text" value={form.reference} onChange={set('reference')} className={inputCls} placeholder="12-digit UTR / transaction ID" autoComplete="off" />
          <span className="block text-xs text-gray-500 mt-1">Copy it from the payment screen. Each ID can be recorded only once.</span>
        </Field>
      )}
      {wantsReference && (
        <Field label="Payment proof (optional)">
          <input type="file" accept="image/*,application/pdf" onChange={(e) => setProofFile(e.target.files?.[0] || null)} className="block w-full text-sm" />
          <span className="block text-xs text-gray-500 mt-1">A screenshot of the UPI success screen, or a PDF.</span>
        </Field>
      )}
      <Field label="Note (optional)">
        <input type="text" value={form.note} onChange={set('note')} className={inputCls} />
      </Field>
    </Shell>
  );
};

// `refund` is money already received that goes back to the payer. onSave gets
// { reason, refundMode, refundDate }.
export const CancelDialog = ({
  title, summary, refund = 0, onSave, onClose,
  submitLabel = 'Cancel this record',
  explanation = 'It stays in the list marked as cancelled, and is left out of all totals. This cannot be undone.',
}) => {
  const [reason, setReason] = useState('');
  const [refundMode, setRefundMode] = useState(RECEIPT_MODES[0]);
  const { saving, error, setError, run } = useSubmit(onClose);

  const submit = () => {
    if (reason.trim().length < 3) return setError('Give the reason.');
    return run(() => onSave({ reason, refundMode, refundDate: todayLocalDateStr() }));
  };

  return (
    <Shell title={title} color="bg-red-600" onClose={() => onClose(false)} onSubmit={submit} saving={saving} submitLabel={submitLabel} error={error}>
      {summary && <p className="text-sm text-gray-600">{summary}</p>}
      <p className="text-sm text-gray-600">{explanation}</p>
      <Field label="Reason">
        <input type="text" value={reason} onChange={(e) => { setReason(e.target.value); setError(''); }} className={inputCls} autoFocus />
      </Field>
      {refund > 0 && (
        <Field label={`${formatRupees(refund)} was received and must be returned. Returned by`}>
          <select value={refundMode} onChange={(e) => setRefundMode(e.target.value)} className={inputCls}>
            {RECEIPT_MODES.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </Field>
      )}
    </Shell>
  );
};
