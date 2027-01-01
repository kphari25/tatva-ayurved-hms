// Balance Sheet as at today: what the business has and owes, worked out from the
// cash book, stock, bills, dues, fixed assets and the loan/deposit/capital
// entries. Prepared for the chartered accountant to check, not a filed statement.
import React, { useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot, setDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { buildLedger, summarize } from '../lib/cashBook';
import { patientMoney } from '../lib/collections';
import { profitLossLines, profitLossTotals } from '../lib/accounts';
import { buildBalanceSheet, stockValueOf } from '../lib/books';
import { canCancelRecords, getCurrentUser } from '../lib/expenses';
import { formatDateOnly, todayLocalDateStr } from '../lib/formatDate';
import { inputCls, rupees } from './accountsShared';

const Lines = ({ lines, total, totalLabel }) => (
  <table className="w-full text-sm">
    <tbody>
      {lines.map(l => (
        <tr key={l.id} className="border-b last:border-0">
          <td className="py-2 pr-3">{l.label}</td>
          <td className="py-2 text-right">{rupees(l.amount)}</td>
        </tr>
      ))}
      <tr className="font-bold border-t-2 border-gray-800">
        <td className="py-2 pr-3">{totalLabel}</td>
        <td className="py-2 text-right">{rupees(total)}</td>
      </tr>
    </tbody>
  </table>
);

const AccountsBalanceSheet = ({ data, book }) => {
  const day = todayLocalDateStr();
  const canEdit = canCancelRecords(getCurrentUser());
  const [settings, setSettings] = useState(undefined);
  const [openingStock, setOpeningStock] = useState('');
  const [error, setError] = useState('');

  useEffect(() => onSnapshot(
    doc(db, 'settings', 'accounts_books'),
    (snap) => {
      const s = snap.exists() ? snap.data() : {};
      setSettings(s);
      setOpeningStock(String(s.opening_stock ?? ''));
    },
    (e) => setError(`Could not load the books settings: ${e.message}`),
  ), []);

  const start = book?.opening_date || '';

  const sheet = useMemo(() => {
    if (!start || settings === undefined) return null;
    const patientRows = patientMoney({ invoices: data.invoices, medicineSales: data.medicine_sales, advances: data.patient_advances });
    const { rows } = buildLedger({
      openingCash: book.opening_cash, openingBank: book.opening_bank, openingDate: start,
      receipts: data.cash_book_receipts, expenses: data.expenses, messExpenses: data.mess_expenses,
      patientRows, patientFrom: book.patient_receipts_from || '',
    });
    const closing = summarize(rows, book.opening_cash, book.opening_bank, '', day);
    const profit = profitLossTotals(profitLossLines({
      invoices: data.invoices, medicineSales: data.medicine_sales, expenses: data.expenses,
      messExpenses: data.mess_expenses, inventory: data.inventory,
      internalUse: data.internal_use_bills, usage: data.inventory_usage,
    }, start)).netProfit;
    return buildBalanceSheet({
      day, cash: closing.closingCash, bank: closing.closingBank, stockValue: stockValueOf(data.inventory),
      invoices: data.invoices, medicineSales: data.medicine_sales, expenses: data.expenses, advances: data.patient_advances,
      assets: data.fixed_assets, entries: data.books_entries, profitSinceStart: profit,
      openingStock: parseFloat(settings.opening_stock) || 0, start,
    });
  }, [data, book, settings, start, day]);

  const saveOpeningStock = async () => {
    try {
      await setDoc(doc(db, 'settings', 'accounts_books'), { opening_stock: parseFloat(openingStock) || 0 }, { merge: true });
    } catch (e) {
      setError(`Could not save: ${e.message}`);
    }
  };

  if (!start) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 text-sm text-amber-900">
        The Balance Sheet needs the date the books start. Set it under <b>Cash &amp; Bank → Opening Balance</b>, with the opening cash and bank balances.
      </div>
    );
  }
  if (!sheet) return <p className="text-gray-500">Loading…</p>;

  return (
    <div className="space-y-6">
      {error && <p className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{error}</p>}

      <div className="bg-white rounded-xl shadow-md p-6">
        <h2 className="text-xl font-bold text-gray-800">Balance Sheet as at {formatDateOnly(day, { day: 'numeric', month: 'long', year: 'numeric' })}</h2>
        <p className="text-xs text-gray-500 mb-4">
          Stock and dues are today&apos;s figures, so this shows the position now, not a past date.
          Books start {formatDateOnly(start, { day: 'numeric', month: 'short', year: 'numeric' })}.
        </p>
        <div className="grid md:grid-cols-2 gap-8">
          <div>
            <h3 className="font-semibold text-gray-700 mb-2">What the business has</h3>
            <Lines lines={sheet.assetLines} total={sheet.totalAssets} totalLabel="Total assets" />
          </div>
          <div>
            <h3 className="font-semibold text-gray-700 mb-2">What it owes, and the owner&apos;s funds</h3>
            <Lines
              lines={[...sheet.liabilityLines, { id: 'owners', label: "Owner's funds (assets less liabilities)", amount: sheet.ownersFunds }]}
              total={sheet.totalLiabilities + sheet.ownersFunds} totalLabel="Total"
            />
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-md p-6">
        <h3 className="font-semibold text-gray-700 mb-1">How the owner&apos;s funds are made up</h3>
        <p className="text-xs text-gray-500 mb-3">The part the records can explain, and what is left over.</p>
        <table className="w-full text-sm">
          <tbody>
            {sheet.explained.map(l => (
              <tr key={l.id} className="border-b"><td className="py-2 pr-3">{l.label}</td><td className="py-2 text-right">{rupees(l.amount)}</td></tr>
            ))}
            <tr className="border-b">
              <td className="py-2 pr-3">Opening position and anything not recorded</td>
              <td className="py-2 text-right font-semibold text-amber-700">{rupees(sheet.remainder)}</td>
            </tr>
            <tr className="font-bold border-t-2 border-gray-800"><td className="py-2 pr-3">Owner&apos;s funds</td><td className="py-2 text-right">{rupees(sheet.ownersFunds)}</td></tr>
          </tbody>
        </table>
        <p className="text-xs text-gray-500 mt-3">
          The left-over line is the owner&apos;s funds at the start, plus whatever the records do not capture, such as money
          paid or received that was never entered in Cash &amp; Bank, or stock and dues that were already there. Show it to your accountant.
        </p>
      </div>

      <div className="bg-white rounded-xl shadow-md p-6">
        <h3 className="font-semibold text-gray-700 mb-2">Stock at the start of the books</h3>
        <div className="flex flex-wrap items-end gap-3">
          <input type="number" min="0" step="any" value={openingStock} onChange={e => setOpeningStock(e.target.value)} disabled={!canEdit} className={`${inputCls} w-48`} placeholder="Value at purchase price" />
          {canEdit && <button onClick={saveOpeningStock} className="px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700">Save</button>}
        </div>
        <p className="text-xs text-gray-500 mt-2">
          The value of medicine stock on the day the books started. It lets the sheet separate the change in stock from the profit.
        </p>
      </div>
    </div>
  );
};

export default AccountsBalanceSheet;
