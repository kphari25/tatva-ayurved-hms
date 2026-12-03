import React, { useEffect, useState } from 'react';
import { ArrowLeft, Search, Trash2, X } from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { GST_CATEGORIES } from '../lib/gstCategories';
import { COLUMNS } from '../lib/manualEntryColumns';
import { isBillOfBatch } from '../lib/purchaseBillPlan';
import { getCurrentUser, isAdminUser } from '../lib/expenses';
import { checkBillDeletion, deleteBill } from '../lib/purchaseBillDelete';

// 'YYYY-MM-DD' → 'DD-MM-YYYY'
const fmtDate = (d) => (d ? String(d).split('T')[0].split('-').reverse().join('-') : '');
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const cellText = (line, col) => {
  if (col.type === 'date') return fmtDate(line[col.key]);
  if (col.type === 'select') {
    const g = GST_CATEGORIES.find(c => c.key === line[col.key]);
    return g ? `${g.label} — ${g.rate}%` : 'Default (12%)';
  }
  return line[col.key];
};

const Detail = ({ label, value }) => (
  <div>
    <div className="text-xs font-medium text-gray-500">{label}</div>
    <div className="text-sm text-gray-900">{value || '—'}</div>
  </div>
);

// Recall of invoices saved from the Manual Entry grid. Admins can delete one,
// which also takes its stock back out of inventory. Given a batch from an
// inventory item, it opens straight on the invoice that added it.
const PurchaseBillViewer = ({ batch, onClose, onDeleted }) => {
  const [bills, setBills] = useState(null);
  const [error, setError] = useState('');
  const [term, setTerm] = useState('');
  const [selected, setSelected] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [notice, setNotice] = useState('');
  const isAdmin = isAdminUser(getCurrentUser());

  useEffect(() => {
    getDocs(collection(db, 'purchase_bills'))
      .then(snap => {
        const loaded = snap.docs
          .map(d => ({ ...d.data(), id: d.id }))
          .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
        setBills(loaded);
        if (!batch) return;
        const match = loaded.find(b => isBillOfBatch(b, batch));
        if (match) setSelected(match);
        else setError('The invoice for this batch was not found. It may have been deleted.');
      })
      .catch(err => {
        console.error('Error loading purchase bills:', err);
        setError('Could not load invoices: ' + err.message);
      });
  }, [batch]);

  const open = (bill) => { setError(''); setNotice(''); setSelected(bill); };

  const handleDelete = async () => {
    const label = selected.header.invoice_no || selected.header.ref_no || '(no number)';
    try {
      setDeleting(true);
      setError('');
      const plan = await checkBillDeletion(selected);
      if (plan.blockers.length) {
        setError(`Invoice ${label} cannot be deleted:\n${plan.blockers.join('\n')}`);
        return;
      }
      const list = (title, names) => (names.length ? `\n\n${title}\n• ${names.join('\n• ')}` : '');
      const ok = window.confirm(`Delete invoice ${label}? This cannot be undone.`
        + list('Its quantities will be taken out of stock for:', plan.changes.filter(c => !c.remove).map(c => c.name))
        + list('These were first added by this invoice and will be removed from inventory:', plan.changes.filter(c => c.remove).map(c => c.name))
        + list('Already gone from inventory, so there is no stock to take back:', plan.missing));
      if (!ok) return;
      await deleteBill(selected, plan);
      setBills(prev => prev.filter(b => b.id !== selected.id));
      setSelected(null);
      setNotice(`Invoice ${label} deleted.`);
      onDeleted?.();
    } catch (err) {
      console.error('Deleting the invoice failed:', err);
      setError('Could not delete the invoice: ' + err.message);
    } finally {
      setDeleting(false);
    }
  };

  const q = term.trim().toLowerCase();
  const matches = (bills || []).filter(b => !q || [b.header.invoice_no, b.header.ref_no, b.header.party]
    .some(v => String(v || '').toLowerCase().includes(q)));
  const th = 'border border-gray-300 px-2 py-2 text-left font-semibold text-gray-700 whitespace-nowrap';
  const td = 'border border-gray-300 px-2 py-1.5 whitespace-nowrap';
  const h = selected?.header;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-[70] p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-[92vw] h-[85vh] flex flex-col">
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {selected && (
              <button onClick={() => { setError(''); setSelected(null); }} className="p-1 text-gray-500 hover:text-gray-800" title="Back to list"><ArrowLeft className="w-5 h-5" /></button>
            )}
            <h3 className="text-lg font-bold text-gray-800">{selected ? `Invoice ${h.invoice_no || h.ref_no || '(no number)'}` : 'Find Invoice'}</h3>
          </div>
          <div className="flex items-center gap-2">
            {selected && isAdmin && (
              <button onClick={handleDelete} disabled={deleting} className="flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-red-700 border border-red-600 rounded-lg hover:bg-red-50 disabled:opacity-50">
                <Trash2 className="w-4 h-4" /> {deleting ? 'Please wait...' : 'Delete Invoice'}
              </button>
            )}
            <button onClick={onClose} className="p-2 text-gray-500 hover:text-gray-800" title="Close"><X className="w-5 h-5" /></button>
          </div>
        </div>

        {error && <p className="mx-6 mt-3 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800 whitespace-pre-line">{error}</p>}
        {notice && !selected && <p className="mx-6 mt-3 p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-800">{notice}</p>}

        {!selected ? (
          <>
            <div className="px-6 pt-4">
              <div className="relative max-w-md">
                <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  autoFocus
                  value={term}
                  onChange={e => setTerm(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && matches.length === 1) open(matches[0]); }}
                  placeholder="Invoice No, Ref. No or supplier"
                  className="w-full pl-9 pr-3 py-2 text-sm border border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>
            <div className="flex-1 overflow-auto px-6 py-4">
              {bills === null && !error && <p className="text-sm text-gray-500">Loading...</p>}
              {bills !== null && matches.length === 0 && (
                <p className="text-sm text-gray-500">{bills.length === 0 ? 'No invoices have been saved yet.' : 'No invoice matches your search.'}</p>
              )}
              {matches.length > 0 && (
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="bg-gray-100">
                      {['Invoice No', 'Ref. No', 'Date', 'Party', 'MOP', 'Medicines', 'Purchase Value'].map(l => <th key={l} className={th}>{l}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {matches.map(b => (
                      <tr key={b.id} onClick={() => open(b)} className="cursor-pointer hover:bg-blue-50">
                        <td className={td}>
                          <button className="text-blue-700 font-medium hover:underline">{b.header.invoice_no || '—'}</button>
                        </td>
                        <td className={td}>{b.header.ref_no || '—'}</td>
                        <td className={td}>{fmtDate(b.header.invoice_date)}</td>
                        <td className={td}>{b.header.party || '—'}</td>
                        <td className={td}>{b.header.mop}</td>
                        <td className={`${td} text-right`}>{b.items.length}</td>
                        <td className={`${td} text-right`}>{money(b.total_purchase_value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 overflow-auto px-6 py-4 space-y-4">
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 p-3 bg-gray-100 border border-gray-300 rounded-lg">
              <Detail label="Invoice No" value={h.invoice_no} />
              <Detail label="Ref. No" value={h.ref_no} />
              <Detail label="Date" value={fmtDate(h.invoice_date)} />
              <Detail label="Stock Date" value={fmtDate(h.stock_date)} />
              <Detail label="MOP" value={h.mop} />
              <Detail label="Cost Centre" value={h.cost_centre} />
              <Detail label="Party" value={h.party} />
              <Detail label="Party Address" value={h.party_address} />
              <Detail label="Party GSTIN" value={h.party_gstin} />
              <Detail label="Agent" value={h.agent} />
              <Detail label="Tax Mode" value={h.tax_mode} />
              <Detail label="Tax Type" value={h.tax_type} />
              <Detail label="Bill Type" value={h.bill_type} />
              <Detail label="Supply" value={selected.supply_type} />
              <Detail label="Flood Cess" value={h.collect_flood_cess ? 'Yes' : 'No'} />
              <Detail label="Saved By" value={selected.created_by} />
            </div>
            <div className="overflow-x-auto">
              <table className="border-collapse text-sm">
                <thead>
                  <tr className="bg-gray-100">
                    <th className={th}>#</th>
                    {COLUMNS.map(c => <th key={c.key} className={th}>{c.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {selected.items.map((line, i) => (
                    <tr key={i}>
                      <td className={`${td} text-gray-400`}>{i + 1}</td>
                      {COLUMNS.map(c => <td key={c.key} className={`${td} ${c.type === 'number' ? 'text-right' : ''}`}>{cellText(line, c)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-sm font-semibold text-gray-800">
              {selected.items.length} medicine{selected.items.length === 1 ? '' : 's'} · Purchase value {money(selected.total_purchase_value)} (before GST and discount)
            </p>
          </div>
        )}
      </div>
    </div>
  );
};

export default PurchaseBillViewer;
