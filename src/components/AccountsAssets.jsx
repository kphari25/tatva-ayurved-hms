// Fixed assets with their yearly depreciation, and the loans, deposits and
// owner's capital entries that the Balance Sheet needs. Entries are cancelled
// with a reason, never deleted.
import React, { useState } from 'react';
import { addDoc, collection, updateDoc, doc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { ASSET_CATEGORIES, ENTRY_KINDS, assetValueOn, depreciationSchedule, entryBalances } from '../lib/books';
import { isCancelled, money } from '../lib/payments';
import { canCancelRecords, getCurrentUser } from '../lib/expenses';
import { formatDateOnly, todayLocalDateStr } from '../lib/formatDate';
import { financialYearLabel, financialYearOf } from '../lib/financialYear';
import { inputCls, rupees } from './accountsShared';

const stamp = () => {
  const u = getCurrentUser();
  return { by: u.email || '', by_name: u.name || '', at: new Date().toISOString() };
};

const AssetsSection = ({ assets, canEdit }) => {
  const today = todayLocalDateStr();
  const [fy, setFy] = useState(financialYearOf(today));
  const [form, setForm] = useState({ name: '', category: 'medical', purchase_date: today, cost: '', rate: '15', in_expenses: false });
  const [error, setError] = useState('');
  const schedule = depreciationSchedule(assets, fy);
  const liveAssets = assets.filter(a => !isCancelled(a)).sort((a, b) => String(b.purchase_date).localeCompare(String(a.purchase_date)));

  const setCategory = (category) => setForm(f => ({ ...f, category, rate: String(ASSET_CATEGORIES.find(c => c.id === category)?.rate ?? f.rate) }));

  const add = async () => {
    const cost = money(form.cost);
    const rate = parseFloat(form.rate);
    if (!form.name.trim()) return setError('Enter the asset name.');
    if (!(cost > 0)) return setError('Enter the cost.');
    if (!form.purchase_date) return setError('Enter the purchase date.');
    if (!(rate >= 0 && rate <= 100)) return setError('Enter the depreciation rate as a percentage.');
    setError('');
    try {
      await addDoc(collection(db, 'fixed_assets'), {
        name: form.name.trim(), category: form.category, purchase_date: form.purchase_date, cost, rate,
        in_expenses: form.in_expenses, created_by: stamp().by, created_at: stamp().at,
      });
      setForm(f => ({ ...f, name: '', cost: '', in_expenses: false }));
    } catch (e) {
      setError(`Could not save: ${e.message}`);
    }
  };

  const cancel = async (asset) => {
    const reason = window.prompt(`Why is "${asset.name}" being removed? (it stays listed, marked cancelled)`);
    if (!reason || reason.trim().length < 3) return;
    const s = stamp();
    await updateDoc(doc(db, 'fixed_assets', asset.id), { cancelled_at: s.at, cancelled_by: s.by, cancel_reason: reason.trim() });
  };

  return (
    <div className="bg-white rounded-xl shadow-md p-6">
      <h2 className="text-xl font-bold text-gray-800 mb-1">Fixed assets</h2>
      <p className="text-xs text-gray-500 mb-4">
        Depreciation is on the written-down value at the rate shown. An asset used for under 180 days in the year it is bought gets half the rate that year.
        Rates are starting points: your accountant should confirm them.
      </p>

      {canEdit && (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end mb-2">
          <div className="col-span-2"><label className="block text-xs text-gray-600 mb-1">Asset</label>
            <input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} className={`${inputCls} w-full`} placeholder="e.g. Steam bath unit" /></div>
          <div><label className="block text-xs text-gray-600 mb-1">Type</label>
            <select value={form.category} onChange={e => setCategory(e.target.value)} className={`${inputCls} w-full`}>
              {ASSET_CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}</select></div>
          <div><label className="block text-xs text-gray-600 mb-1">Purchase date</label>
            <input type="date" value={form.purchase_date} onChange={e => setForm({ ...form, purchase_date: e.target.value })} className={`${inputCls} w-full`} /></div>
          <div><label className="block text-xs text-gray-600 mb-1">Cost (₹)</label>
            <input type="number" min="0" step="any" value={form.cost} onChange={e => setForm({ ...form, cost: e.target.value })} className={`${inputCls} w-full`} /></div>
          <div><label className="block text-xs text-gray-600 mb-1">Depreciation % a year</label>
            <input type="number" min="0" max="100" step="any" value={form.rate} onChange={e => setForm({ ...form, rate: e.target.value })} className={`${inputCls} w-full`} /></div>
        </div>
      )}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-4 mb-4">
          <label className="text-sm text-gray-700 flex items-center gap-2">
            <input type="checkbox" checked={form.in_expenses} onChange={e => setForm({ ...form, in_expenses: e.target.checked })} />
            The price was also entered as an expense
          </label>
          <button onClick={add} className="px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700">Add asset</button>
          {error && <span className="text-sm text-red-700">{error}</span>}
        </div>
      )}

      <div className="overflow-x-auto mb-6">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-gray-600 border-b">
            <th className="py-2 pr-3">Asset</th><th className="py-2 pr-3">Bought</th><th className="py-2 pr-3 text-right">Cost</th>
            <th className="py-2 pr-3 text-right">Rate</th><th className="py-2 pr-3 text-right">Value today</th><th /></tr></thead>
          <tbody>
            {liveAssets.map(a => (
              <tr key={a.id} className="border-b last:border-0">
                <td className="py-2 pr-3">{a.name}{a.in_expenses && <span className="ml-2 text-xs text-gray-500">(also in expenses)</span>}</td>
                <td className="py-2 pr-3 whitespace-nowrap">{formatDateOnly(a.purchase_date)}</td>
                <td className="py-2 pr-3 text-right">{rupees(a.cost)}</td>
                <td className="py-2 pr-3 text-right">{a.rate}%</td>
                <td className="py-2 pr-3 text-right font-semibold">{rupees(assetValueOn(a, today).net)}</td>
                <td className="py-2 text-right">{canEdit && <button onClick={() => cancel(a)} className="text-xs text-red-700 hover:underline">Remove</button>}</td>
              </tr>
            ))}
            {liveAssets.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-gray-500">No fixed assets entered yet</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="flex items-center gap-3 mb-2">
        <h3 className="font-semibold text-gray-700">Depreciation for the year</h3>
        <select value={fy} onChange={e => setFy(Number(e.target.value))} className={inputCls}>
          {Array.from({ length: 6 }, (_, i) => financialYearOf(today) - i).map(y => <option key={y} value={y}>{financialYearLabel(y)}</option>)}
        </select>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-gray-600 border-b">
            <th className="py-2 pr-3">Asset</th><th className="py-2 pr-3 text-right">Opening value</th><th className="py-2 pr-3 text-right">Added</th>
            <th className="py-2 pr-3 text-right">Depreciation</th><th className="py-2 text-right">Closing value</th></tr></thead>
          <tbody>
            {schedule.rows.map(r => (
              <tr key={r.asset.id} className="border-b last:border-0">
                <td className="py-2 pr-3">{r.asset.name}</td><td className="py-2 pr-3 text-right">{rupees(r.opening)}</td>
                <td className="py-2 pr-3 text-right">{rupees(r.additions)}</td><td className="py-2 pr-3 text-right">{rupees(r.depreciation)}</td>
                <td className="py-2 text-right">{rupees(r.closing)}</td>
              </tr>
            ))}
            <tr className="font-bold border-t-2 border-gray-800"><td className="py-2 pr-3">Total</td>
              <td className="py-2 pr-3 text-right">{rupees(schedule.opening)}</td><td className="py-2 pr-3 text-right">{rupees(schedule.additions)}</td>
              <td className="py-2 pr-3 text-right">{rupees(schedule.depreciation)}</td><td className="py-2 text-right">{rupees(schedule.closing)}</td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
};

const EntriesSection = ({ entries, canEdit }) => {
  const today = todayLocalDateStr();
  const [form, setForm] = useState({ kind: 'loan', direction: 'in', party: '', amount: '', date: today, note: '' });
  const [error, setError] = useState('');
  const kind = ENTRY_KINDS.find(k => k.id === form.kind);
  const balances = entryBalances(entries);
  const rows = entries.filter(e => !isCancelled(e)).sort((a, b) => String(b.date).localeCompare(String(a.date)));

  const add = async () => {
    const amount = money(form.amount);
    if (!(amount > 0)) return setError('Enter the amount.');
    if (!form.date) return setError('Enter the date.');
    if (!form.party.trim()) return setError('Enter who it is with (bank, person, landlord…).');
    setError('');
    try {
      await addDoc(collection(db, 'books_entries'), {
        kind: form.kind, direction: form.direction, party: form.party.trim(), amount, date: form.date, note: form.note.trim(),
        created_by: stamp().by, created_at: stamp().at,
      });
      setForm(f => ({ ...f, party: '', amount: '', note: '' }));
    } catch (e) {
      setError(`Could not save: ${e.message}`);
    }
  };

  const cancel = async (entry) => {
    const reason = window.prompt('Why is this entry being removed? (it stays listed, marked cancelled)');
    if (!reason || reason.trim().length < 3) return;
    const s = stamp();
    await updateDoc(doc(db, 'books_entries', entry.id), { cancelled_at: s.at, cancelled_by: s.by, cancel_reason: reason.trim() });
  };

  const labelOf = (e) => { const k = ENTRY_KINDS.find(x => x.id === e.kind); return e.direction === 'in' ? k?.inLabel : k?.outLabel; };

  return (
    <div className="bg-white rounded-xl shadow-md p-6">
      <h2 className="text-xl font-bold text-gray-800 mb-1">Loans, deposits and owner&apos;s capital</h2>
      <p className="text-xs text-gray-500 mb-4">
        These record the balances for the Balance Sheet. The money itself still has to be entered in Cash &amp; Bank
        (a receipt for money in, or an expense for money out) so the cash and bank balances stay right.
      </p>
      <div className="flex flex-wrap gap-x-8 gap-y-1 text-sm mb-4">
        <span>Loans owed: <b>{rupees(balances.loan)}</b></span>
        <span>Deposits held: <b>{rupees(balances.deposit_held)}</b></span>
        <span>Deposits given: <b>{rupees(balances.deposit_given)}</b></span>
        <span>Capital less drawings: <b>{rupees(balances.capital)}</b></span>
      </div>

      {canEdit && (
        <div className="grid grid-cols-2 md:grid-cols-6 gap-3 items-end mb-2">
          <div className="col-span-2"><label className="block text-xs text-gray-600 mb-1">Kind</label>
            <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} className={`${inputCls} w-full`}>
              {ENTRY_KINDS.map(k => <option key={k.id} value={k.id}>{k.label}</option>)}</select></div>
          <div><label className="block text-xs text-gray-600 mb-1">What happened</label>
            <select value={form.direction} onChange={e => setForm({ ...form, direction: e.target.value })} className={`${inputCls} w-full`}>
              <option value="in">{kind.inLabel}</option><option value="out">{kind.outLabel}</option></select></div>
          <div><label className="block text-xs text-gray-600 mb-1">With</label>
            <input value={form.party} onChange={e => setForm({ ...form, party: e.target.value })} className={`${inputCls} w-full`} placeholder="Bank / person" /></div>
          <div><label className="block text-xs text-gray-600 mb-1">Date</label>
            <input type="date" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} className={`${inputCls} w-full`} /></div>
          <div><label className="block text-xs text-gray-600 mb-1">Amount (₹)</label>
            <input type="number" min="0" step="any" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} className={`${inputCls} w-full`} /></div>
        </div>
      )}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <input value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} className={`${inputCls} w-72 max-w-full`} placeholder="Note (optional)" />
          <button onClick={add} className="px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700">Add entry</button>
          {error && <span className="text-sm text-red-700">{error}</span>}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-gray-600 border-b">
            <th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Entry</th><th className="py-2 pr-3">With</th><th className="py-2 pr-3 text-right">Amount</th><th /></tr></thead>
          <tbody>
            {rows.map(e => (
              <tr key={e.id} className="border-b last:border-0">
                <td className="py-2 pr-3 whitespace-nowrap">{formatDateOnly(e.date)}</td>
                <td className="py-2 pr-3">{ENTRY_KINDS.find(k => k.id === e.kind)?.label.split(' (')[0]} · {labelOf(e)}{e.note && <span className="block text-xs text-gray-500">{e.note}</span>}</td>
                <td className="py-2 pr-3">{e.party}</td>
                <td className="py-2 pr-3 text-right font-semibold">{rupees(e.amount)}</td>
                <td className="py-2 text-right">{canEdit && <button onClick={() => cancel(e)} className="text-xs text-red-700 hover:underline">Remove</button>}</td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-gray-500">No entries yet</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const AccountsAssets = ({ data }) => {
  const canEdit = canCancelRecords(getCurrentUser());
  return (
    <div className="space-y-6">
      <AssetsSection assets={data.fixed_assets} canEdit={canEdit} />
      <EntriesSection entries={data.books_entries} canEdit={canEdit} />
    </div>
  );
};

export default AccountsAssets;
