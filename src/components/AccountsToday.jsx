// One day's money: what came in from patients (by source and mode), what was
// paid out, the closing cash and bank balances, and the day-close cash count.
import React, { useState } from 'react';
import { todayLocalDateStr, formatDateOnly } from '../lib/formatDate';
import { MODES, SOURCES, between, collectionTotals } from '../lib/collections';
import { buildLedger, summarize } from '../lib/cashBook';
import { money } from '../lib/payments';
import { inputCls, rupees } from './accountsShared';
import DayCloseCard from './DayCloseCard';

const Tile = ({ label, value, className = 'text-gray-900', hint }) => (
  <div className="bg-white rounded-xl shadow-md p-4">
    <p className="text-sm text-gray-600">{label}</p>
    <p className={`text-2xl font-bold ${className}`}>{value}</p>
    {hint && <p className="text-xs text-gray-500 mt-1">{hint}</p>}
  </div>
);

const Breakdown = ({ title, rows, total }) => (
  <div className="bg-white rounded-xl shadow-md p-6">
    <h2 className="text-lg font-bold mb-3">{title}</h2>
    <table className="w-full text-sm">
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label} className="border-b">
            <td className="py-1.5">{label}</td>
            <td className={`py-1.5 text-right ${value ? '' : 'text-gray-400'}`}>{rupees(value)}</td>
          </tr>
        ))}
        <tr className="font-bold"><td className="py-1.5">Total</td><td className="py-1.5 text-right">{rupees(total)}</td></tr>
      </tbody>
    </table>
  </div>
);

const AccountsToday = ({ data, book, patientRows }) => {
  const [date, setDate] = useState(todayLocalDateStr());

  const todays = between(patientRows, date, date);
  const totals = collectionTotals(todays);

  const receipts = data.cash_book_receipts;
  const expenses = data.expenses;
  const messExpenses = data.mess_expenses;

  // Everything dated this day, whether or not the cash book has started.
  const dayRows = buildLedger({ receipts, expenses, messExpenses }).rows.filter(r => r.date === date);
  const payments = dayRows.filter(r => r.cashOut || r.bankOut);
  const typed = dayRows.filter(r => r.kind === 'receipt');
  const paidOut = money(payments.reduce((s, r) => s + r.cashOut + r.bankOut, 0));

  const covered = Boolean(book?.opening_date) && date >= book.opening_date;
  const patientFrom = book?.patient_receipts_from || '';
  const closing = covered && summarize(
    buildLedger({
      openingCash: book.opening_cash, openingBank: book.opening_bank, openingDate: book.opening_date,
      receipts, expenses, messExpenses, patientRows, patientFrom,
    }).rows,
    book.opening_cash, book.opening_bank, date, date,
  );
  const billMoneyInBook = Boolean(patientFrom) && date >= patientFrom;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <input type="date" value={date} max={todayLocalDateStr()} onChange={(e) => e.target.value && setDate(e.target.value)} className={inputCls} aria-label="Day" />
        {date !== todayLocalDateStr() && (
          <button onClick={() => setDate(todayLocalDateStr())} className="px-3 py-2 border border-gray-300 rounded-lg bg-white hover:bg-gray-50 text-sm">Go to today</button>
        )}
        <span className="text-sm text-gray-600">{formatDateOnly(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Tile label="Collected from patients" value={rupees(totals.net)} className="text-green-700"
          hint={totals.returned ? `${rupees(totals.received)} received, ${rupees(totals.returned)} returned` : undefined} />
        <Tile label="Paid out" value={rupees(paidOut)} className="text-red-700" />
        <Tile label="Closing cash" value={closing ? rupees(closing.closingCash) : '—'} />
        <Tile label="Closing bank" value={closing ? rupees(closing.closingBank) : '—'} />
      </div>

      {closing && !billMoneyInBook && (
        <p className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-800">
          The closing balances do not take money from bills automatically for this date: they include only receipts typed into the
          Cash &amp; Bank Book. An administrator can turn this on under Cash &amp; Bank → Opening Balance.
        </p>
      )}

      <div className="grid md:grid-cols-2 gap-6">
        <Breakdown title="Collection by source" rows={SOURCES.map(s => [s.label, totals.bySource[s.id]])} total={totals.net} />
        <Breakdown title="Collection by mode" rows={MODES.filter(m => m !== 'Other' || totals.byMode[m]).map(m => [m, totals.byMode[m]])} total={totals.net} />
      </div>

      <div className="bg-white rounded-xl shadow-md p-6 overflow-x-auto">
        <h2 className="text-lg font-bold mb-3">Money from patients</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-600 border-b">
              <th className="py-2 pr-3">Number</th><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Source</th>
              <th className="py-2 pr-3">Mode</th><th className="py-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {todays.map(r => (
              <tr key={r.key} className="border-b last:border-0">
                <td className="py-2 pr-3 whitespace-nowrap">{r.number || '—'}</td>
                <td className="py-2 pr-3">{r.party || '—'}</td>
                <td className="py-2 pr-3">{SOURCES.find(s => s.id === r.source)?.label}{r.kind === 'returned' && ' (returned)'}</td>
                <td className="py-2 pr-3">{r.mode}</td>
                <td className={`py-2 text-right ${r.amount < 0 ? 'text-red-700' : ''}`}>{rupees(r.amount)}</td>
              </tr>
            ))}
            {todays.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-gray-500">No money from patients on this day</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl shadow-md p-6">
          <h2 className="text-lg font-bold mb-3">Paid out</h2>
          {payments.length === 0 && <p className="text-sm text-gray-500">Nothing was paid on this day.</p>}
          <ul className="text-sm">
            {payments.map(r => (
              <li key={r.key} className="flex justify-between gap-3 py-1.5 border-b last:border-0">
                <span>{r.description}{r.party && ` · ${r.party}`} <span className="text-gray-400">({r.cashOut ? 'Cash' : 'Bank'})</span></span>
                <span className="whitespace-nowrap">{rupees(r.cashOut + r.bankOut)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="bg-white rounded-xl shadow-md p-6">
          <h2 className="text-lg font-bold mb-1">Receipts typed into the book</h2>
          <p className="text-xs text-gray-500 mb-3">Not part of the collection figures above.</p>
          {typed.length === 0 && <p className="text-sm text-gray-500">None on this day.</p>}
          <ul className="text-sm">
            {typed.map(r => (
              <li key={r.key} className="flex justify-between gap-3 py-1.5 border-b last:border-0">
                <span>{r.description || '—'}{r.party && ` · ${r.party}`}</span>
                <span className="whitespace-nowrap">{rupees(r.cashIn + r.bankIn)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <DayCloseCard key={date} date={date} expected={closing ? money(closing.closingCash) : null} closes={data.day_closes} />
    </div>
  );
};

export default AccountsToday;
