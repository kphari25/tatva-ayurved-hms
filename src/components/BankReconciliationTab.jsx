// Bank reconciliation: upload the bank statement (Excel or CSV), match each
// credit to a recorded UPI payment by transaction ID and amount, and mark the
// matches Verified in one go. Amount differences, unknown credits and payments
// missing from the statement are listed for a person to look at.
import React, { useState } from 'react';
import { Upload, CheckCircle, AlertTriangle } from 'lucide-react';
import * as XLSX from 'xlsx';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { formatRupees } from '../lib/payments';
import { parseStatement, reconcile } from '../lib/bankReconciliation';
import { setPaymentVerification } from '../lib/billing';

// payment_references records the kind as 'invoice' / 'medicine_sale' / 'advance';
// billing.js wants the collection name for bills.
const KIND = { invoice: 'invoices', medicine_sale: 'medicine_sales', advance: 'advance' };

const who = (r) => [r.patient_name, r.bill_number || (r.bill_kind === 'advance' ? 'Advance' : '')].filter(Boolean).join(' · ') || '—';

const Section = ({ title, tone, children, count }) => (
  <div className="mb-6">
    <h3 className={`font-semibold mb-2 ${tone}`}>{title} ({count})</h3>
    {children}
  </div>
);

const BankReconciliationTab = () => {
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(null); // { done, total, failed: [] }

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setError(''); setResult(null); setProgress(null); setFileName(file.name);
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
      const parsed = parseStatement(rows);
      if (parsed.error) { setError(parsed.error); return; }
      const snap = await getDocs(collection(db, 'payment_references'));
      setResult({ ...reconcile(parsed.credits, snap.docs.map(d => d.data())), creditCount: parsed.credits.length });
    } catch (err) {
      setError('Could not read the statement: ' + err.message);
    } finally {
      setBusy(false);
    }
  };

  const toVerify = result ? result.matched.filter(m => !m.alreadyVerified) : [];

  const markVerified = async () => {
    const failed = [];
    setProgress({ done: 0, total: toVerify.length, failed });
    for (let i = 0; i < toVerify.length; i++) {
      const { record, credit } = toVerify[i];
      try {
        await setPaymentVerification(KIND[record.bill_kind], record.bill_id, record.payment_id, {
          status: 'verified', note: `Bank statement match${credit.date ? ` (credited ${credit.date})` : ''}`,
        });
      } catch (err) {
        failed.push(`${who(record)} (${record.reference}): ${err.message}`);
      }
      setProgress({ done: i + 1, total: toVerify.length, failed: [...failed] });
    }
    // Reflect what was done.
    setResult(prev => ({
      ...prev,
      matched: prev.matched.map(m => (toVerify.includes(m) && !failed.some(f => f.includes(m.record.reference)) ? { ...m, alreadyVerified: true } : m)),
    }));
  };

  const th = 'py-2 pr-3 text-left text-gray-600';
  return (
    <div className="bg-white rounded-xl shadow-md p-6">
      <div className="flex flex-wrap items-center gap-3 mb-2">
        <label className={`px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 flex items-center gap-2 cursor-pointer ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
          <Upload className="w-4 h-4" /> {busy ? 'Reading…' : 'Upload bank statement'}
          <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={onFile} disabled={busy} />
        </label>
        {fileName && <span className="text-sm text-gray-600">{fileName}</span>}
      </div>
      <p className="text-xs text-gray-500 mb-4">
        Excel or CSV from the bank, with Date, Narration and Credit/Deposit columns. Each credit is matched to a UPI payment by its transaction ID, and the amount must agree. Nothing changes until you press the Verify button.
      </p>

      {error && <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{error}</div>}

      {result && (
        <>
          <div className="mb-5 p-3 bg-gray-50 border border-gray-200 rounded-lg text-sm flex flex-wrap gap-x-6 gap-y-1">
            <span>{result.creditCount} credits in statement</span>
            <span className="text-green-700">{result.matched.length} matched</span>
            <span className="text-amber-700">{result.mismatched.length + result.held.length} need a look</span>
            <span className="text-gray-700">{result.unmatched.length} not recorded in the app</span>
            <span className="text-red-700">{result.notInStatement.length} pending, not in statement</span>
          </div>

          <Section title="Matched — amount and transaction ID agree" tone="text-green-700" count={result.matched.length}>
            {result.matched.length > 0 && (
              <>
                <table className="w-full text-sm mb-3">
                  <thead><tr className="border-b"><th className={th}>Credited</th><th className={th}>Transaction ID</th><th className={th}>Payment</th><th className={`${th} text-right`}>Amount</th><th className={th}>Status</th></tr></thead>
                  <tbody>
                    {result.matched.map((m, i) => (
                      <tr key={i} className="border-b last:border-0">
                        <td className="py-2 pr-3 whitespace-nowrap">{m.credit.date || '—'}</td>
                        <td className="py-2 pr-3 font-mono text-xs">{m.reference}</td>
                        <td className="py-2 pr-3">{who(m.record)}</td>
                        <td className="py-2 pr-3 text-right font-semibold">{formatRupees(m.credit.amount)}</td>
                        <td className="py-2 pr-3">{m.failed ? <span className="text-red-700">Marked failed — check</span> : m.alreadyVerified ? <span className="text-green-700">Verified</span> : <span className="text-amber-700">Pending</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {toVerify.length > 0 && (
                  <button onClick={markVerified} disabled={progress && progress.done < progress.total} className="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 flex items-center gap-2">
                    <CheckCircle className="w-4 h-4" /> Verify {toVerify.length} matched payment{toVerify.length === 1 ? '' : 's'}
                  </button>
                )}
                {progress && (
                  <p className="text-sm mt-2 text-gray-700">
                    {progress.done} of {progress.total} done{progress.failed.length ? `, ${progress.failed.length} could not be verified:` : '.'}
                    {progress.failed.map((f, i) => <span key={i} className="block text-red-700">{f}</span>)}
                  </p>
                )}
              </>
            )}
          </Section>

          {result.mismatched.length + result.held.length > 0 && (
            <Section title="Needs a look — never verified automatically" tone="text-amber-700" count={result.mismatched.length + result.held.length}>
              <table className="w-full text-sm">
                <thead><tr className="border-b"><th className={th}>Transaction ID</th><th className={th}>Payment</th><th className={`${th} text-right`}>In app</th><th className={`${th} text-right`}>In bank</th><th className={th}>Why</th></tr></thead>
                <tbody>
                  {[...result.mismatched.map(m => ({ ...m, why: 'Amount differs' })), ...result.held.map(m => ({ ...m, why: 'Credited more than once' }))].map((m, i) => (
                    <tr key={i} className="border-b last:border-0">
                      <td className="py-2 pr-3 font-mono text-xs">{m.reference}</td>
                      <td className="py-2 pr-3">{who(m.record)}</td>
                      <td className="py-2 pr-3 text-right">{formatRupees(m.record.amount)}</td>
                      <td className="py-2 pr-3 text-right">{formatRupees(m.credit.amount)}</td>
                      <td className="py-2 pr-3 text-amber-700 flex items-center gap-1"><AlertTriangle className="w-4 h-4" />{m.why}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          )}

          <Section title="In the bank, not recorded in the app" tone="text-gray-700" count={result.unmatched.length}>
            {result.unmatched.length > 0 && (
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b"><th className={th}>Date</th><th className={th}>Narration</th><th className={`${th} text-right`}>Amount</th></tr></thead>
                  <tbody>
                    {result.unmatched.map((c, i) => (
                      <tr key={i} className="border-b last:border-0">
                        <td className="py-2 pr-3 whitespace-nowrap">{c.date || '—'}</td>
                        <td className="py-2 pr-3 text-xs break-all">{c.description}</td>
                        <td className="py-2 pr-3 text-right font-semibold">{formatRupees(c.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Section>

          <Section title="Pending in the app, not in this statement" tone="text-red-700" count={result.notInStatement.length}>
            {result.notInStatement.length > 0 && (
              <>
                <p className="text-xs text-gray-500 mb-2">The money may not have arrived yet, or is in a different statement period.</p>
                <table className="w-full text-sm">
                  <thead><tr className="border-b"><th className={th}>Date</th><th className={th}>Transaction ID</th><th className={th}>Payment</th><th className={`${th} text-right`}>Amount</th></tr></thead>
                  <tbody>
                    {result.notInStatement.map((r, i) => (
                      <tr key={i} className="border-b last:border-0">
                        <td className="py-2 pr-3 whitespace-nowrap">{r.date || '—'}</td>
                        <td className="py-2 pr-3 font-mono text-xs">{r.reference}</td>
                        <td className="py-2 pr-3">{who(r)}</td>
                        <td className="py-2 pr-3 text-right font-semibold">{formatRupees(r.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </Section>
        </>
      )}
    </div>
  );
};

export default BankReconciliationTab;
