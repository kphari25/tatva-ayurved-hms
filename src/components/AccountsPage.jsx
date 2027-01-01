// The Accounts module: today's money, collections over time, the cash and bank
// book and the Profit & Loss, all worked out from the records staff already
// enter. The only thing entered here is the day-close cash count.
import React, { useEffect, useMemo, useState } from 'react';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { patientMoney } from '../lib/collections';
import { getCurrentUser } from '../lib/expenses';
import { useLiveCollections } from './accountsShared';
import { hasModuleAccess } from './UserManagement';
import AccountsToday from './AccountsToday';
import AccountsCollections from './AccountsCollections';
import AccountsProfitLoss from './AccountsProfitLoss';
import AccountsBalanceSheet from './AccountsBalanceSheet';
import AccountsAssets from './AccountsAssets';
import CashBankBook from './CashBankBook';

const COLLECTIONS = [
  'invoices', 'medicine_sales', 'patient_advances', 'expenses', 'mess_expenses',
  'cash_book_receipts', 'inventory', 'internal_use_bills', 'inventory_usage', 'day_closes', 'fixed_assets', 'books_entries',
];

const TABS = [
  { id: 'today', label: 'Today' },
  { id: 'collections', label: 'Collections' },
  { id: 'book', label: 'Cash & Bank', module: 'cash-bank-book' },
  { id: 'pnl', label: 'Profit & Loss', module: 'profit-loss' },
  { id: 'balance', label: 'Balance Sheet', module: 'profit-loss' },
  { id: 'assets', label: 'Assets & Loans', module: 'profit-loss' },
];

const AccountsPage = () => {
  const [tab, setTab] = useState('today');
  const [book, setBook] = useState(undefined);
  const [bookError, setBookError] = useState('');
  const { data, error } = useLiveCollections(COLLECTIONS);
  const user = getCurrentUser();
  const tabs = TABS.filter(t => !t.module || hasModuleAccess(user, t.module));

  useEffect(() => onSnapshot(
    doc(db, 'settings', 'cash_bank_book'),
    (snap) => setBook(snap.exists() ? snap.data() : null),
    (e) => setBookError(`Could not load the cash book settings: ${e.message}`),
  ), []);

  const patientRows = useMemo(
    () => (data ? patientMoney({ invoices: data.invoices, medicineSales: data.medicine_sales, advances: data.patient_advances }) : []),
    [data],
  );

  const ready = data && book !== undefined;

  return (
    <div className="p-6 bg-gray-50 min-h-screen text-gray-900">
      <h1 className="text-3xl font-bold text-gray-800">Accounts</h1>
      <p className="text-sm text-gray-600 mb-4">Worked out from invoices, medicine bills, advances and expenses</p>
      <div className="flex flex-wrap gap-2 border-b mb-6">
        {tabs.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)}
            className={`px-4 py-2 -mb-px border-b-2 font-medium ${tab === t.id ? 'border-teal-600 text-teal-700' : 'border-transparent text-gray-600 hover:text-gray-900'}`}>
            {t.label}
          </button>
        ))}
      </div>

      {(error || bookError) && <p className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{error || bookError}</p>}

      {tab === 'book' ? (
        <div className="-m-6"><CashBankBook /></div>
      ) : !ready ? (
        !(error || bookError) && <p className="text-gray-500">Loading…</p>
      ) : (
        <>
          {tab === 'today' && <AccountsToday data={data} book={book} patientRows={patientRows} />}
          {tab === 'collections' && <AccountsCollections patientRows={patientRows} />}
          {tab === 'pnl' && <AccountsProfitLoss data={data} />}
          {tab === 'balance' && <AccountsBalanceSheet data={data} book={book} />}
          {tab === 'assets' && <AccountsAssets data={data} />}
        </>
      )}
    </div>
  );
};

export default AccountsPage;
