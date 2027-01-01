import React, { useState, useEffect, useMemo } from 'react';
import { IndianRupee, Printer, RefreshCw, ChevronDown, ChevronRight, Calendar } from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { getFinancialsStartDate, setFinancialsStartDate, getPLStartDate, setPLStartDate } from '../lib/appSettings';
import { escapeHtml } from '../lib/escapeHtml';
import { profitLossLines, linesBetween, profitLossTotals, recordsToCheck, dayKey } from '../lib/accounts';
import RecordsToCheck from './RecordsToCheck';

const fmt = (n) => `₹${(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;

const monthLabel = (year, month) =>
  new Date(year, month, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

const emptyTotals = () => ({
  opRevenue: 0,
  ipRevenue: 0,
  medicineRevenue: 0,
  totalRevenue: 0,
  medicinePurchaseExpense: 0,
  messExpense: 0,
  salaryExpense: 0,
  otherExpenseByCategory: {},
  totalExpenses: 0,
  netProfit: 0
});

// The same calculation as the P&L Statement (lib/accounts.js). "Total
// Expenses" here includes the medicines purchased.
const aggregateRange = (lines, startDate, endDate) => {
  const t = profitLossTotals(linesBetween(lines, dayKey(startDate), dayKey(endDate)));
  const { mess = 0, salary = 0, ...others } = t.byCategory;
  return {
    opRevenue: t.income.op,
    ipRevenue: t.income.ip,
    medicineRevenue: t.income.medicine,
    totalRevenue: t.totalIncome,
    medicinePurchaseExpense: t.cost,
    messExpense: mess,
    salaryExpense: salary,
    otherExpenseByCategory: others,
    totalExpenses: t.cost + t.totalExpenses,
    netProfit: t.netProfit
  };
};

const quickRanges = {
  'this-month': () => {
    const now = new Date();
    return [new Date(now.getFullYear(), now.getMonth(), 1), now];
  },
  'last-month': () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59);
    return [start, end];
  },
  'this-year': () => {
    const now = new Date();
    return [new Date(now.getFullYear(), 0, 1), now];
  }
};

const Financials = ({ isAdmin = false }) => {
  const [loading, setLoading] = useState(true);
  const [rawData, setRawData] = useState(null);
  // Financials "books start" date (YYYY-MM-DD, '' = no cut-off); undefined until loaded.
  // Entries dated before it are left out of every figure on this page — not deleted.
  const [startDate, setStartDateState] = useState(undefined);
  const [startDateDraft, setStartDateDraft] = useState('');
  const [savingStartDate, setSavingStartDate] = useState(false);
  // The P&L Statement has its own start date; it is shown here too so both can be set together.
  const [plStartDate, setPlStartDateState] = useState(undefined);
  const [plDraft, setPlDraft] = useState('');
  const [savingPl, setSavingPl] = useState(false);
  const [rangeMode, setRangeMode] = useState('this-month');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [expandedMonth, setExpandedMonth] = useState(null);

  useEffect(() => {
    getFinancialsStartDate().then((d) => { setStartDateState(d); setStartDateDraft(d); });
  }, []);

  useEffect(() => {
    getPLStartDate().then((d) => { setPlStartDateState(d); setPlDraft(d); });
  }, []);

  const savePlStartDate = async (value) => {
    try {
      setSavingPl(true);
      await setPLStartDate(value);
      setPlStartDateState(value);
      setPlDraft(value);
    } catch (error) {
      console.error('Error saving P&L start date:', error);
      alert('Could not save the P&L start date: ' + error.message);
    } finally {
      setSavingPl(false);
    }
  };

  useEffect(() => {
    if (startDate === undefined) return; // wait for the start date to load
    loadData();
  }, [startDate]);

  const saveStartDate = async (value) => {
    try {
      setSavingStartDate(true);
      await setFinancialsStartDate(value);
      setStartDateState(value);
      setStartDateDraft(value);
    } catch (error) {
      console.error('Error saving Financials start date:', error);
      alert('Could not save the start date: ' + error.message);
    } finally {
      setSavingStartDate(false);
    }
  };

  const loadData = async () => {
    try {
      setLoading(true);
      const [invoices, medicineSales, expenses, messExpenses, inventory, payroll, internalUse, usage] = (await Promise.all([
        getDocs(collection(db, 'invoices')),
        getDocs(collection(db, 'medicine_sales')),
        getDocs(collection(db, 'expenses')),
        getDocs(collection(db, 'mess_expenses')),
        getDocs(collection(db, 'inventory')),
        getDocs(collection(db, 'hr_payroll')),
        getDocs(collection(db, 'internal_use_bills')),
        getDocs(collection(db, 'inventory_usage'))
      ])).map((snap) => snap.docs.map((d) => ({ ...d.data(), id: d.id })));

      // Anything dated before the start date is left out of every figure.
      setRawData({
        lines: profitLossLines({ invoices, medicineSales, expenses, messExpenses, inventory, internalUse, usage }, startDate),
        toCheck: recordsToCheck({ invoices, payroll })
      });
    } catch (error) {
      console.error('Error loading financials data:', error);
      alert('Failed to load financials data: ' + error.message);
    } finally {
      setLoading(false);
    }
  };

  const selectedRange = useMemo(() => {
    if (rangeMode === 'custom') {
      const now = new Date();
      const start = customStart ? new Date(customStart + 'T00:00:00') : new Date(now.getFullYear(), now.getMonth(), 1);
      const end = customEnd ? new Date(customEnd + 'T23:59:59') : now;
      return [start, end];
    }
    return quickRanges[rangeMode]();
  }, [rangeMode, customStart, customEnd]);

  const summary = useMemo(() => {
    if (!rawData) return emptyTotals();
    return aggregateRange(rawData.lines, selectedRange[0], selectedRange[1]);
  }, [rawData, selectedRange]);

  const monthlyLedger = useMemo(() => {
    if (!rawData) return [];

    const allDates = rawData.lines.map((l) => new Date(l.date + 'T00:00:00'));

    const now = new Date();
    let earliest = new Date(now.getFullYear(), now.getMonth() - 11, 1); // fallback: last 12 months
    if (allDates.length > 0) {
      const minDate = new Date(allDates.reduce((min, d) => Math.min(min, d), Infinity));
      earliest = new Date(minDate.getFullYear(), minDate.getMonth(), 1);
    }

    const months = [];
    let cursor = new Date(now.getFullYear(), now.getMonth(), 1);
    while (cursor >= earliest) {
      const year = cursor.getFullYear();
      const month = cursor.getMonth();
      const monthStart = new Date(year, month, 1);
      const monthEnd = new Date(year, month + 1, 0, 23, 59, 59);
      months.push({
        key: `${year}-${String(month + 1).padStart(2, '0')}`,
        label: monthLabel(year, month),
        totals: aggregateRange(rawData.lines, monthStart, monthEnd)
      });
      cursor = new Date(year, month - 1, 1);
    }

    return months;
  }, [rawData]);

  const handlePrintSummary = () => {
    const [start, end] = selectedRange;
    const rangeLabel = `${start.toLocaleDateString('en-IN')} - ${end.toLocaleDateString('en-IN')}`;
    const spansMultipleMonths =
      start.getFullYear() !== end.getFullYear() || start.getMonth() !== end.getMonth();

    const otherExpenseRows = Object.entries(summary.otherExpenseByCategory)
      .map(
        ([cat, amt]) => `
        <tr><td>${escapeHtml(cat.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))}</td><td style="text-align:right;">${fmt(amt)}</td></tr>`
      )
      .join('');

    const monthlyRows = spansMultipleMonths
      ? monthlyLedger
          .filter((m) => {
            const [y, mo] = m.key.split('-').map(Number);
            const mDate = new Date(y, mo - 1, 1);
            return mDate >= new Date(start.getFullYear(), start.getMonth(), 1) && mDate <= end;
          })
          .map(
            (m) => `
            <tr>
              <td>${m.label}</td>
              <td style="text-align:right;">${fmt(m.totals.totalRevenue)}</td>
              <td style="text-align:right;">${fmt(m.totals.totalExpenses)}</td>
              <td style="text-align:right;">${fmt(m.totals.netProfit)}</td>
            </tr>`
          )
          .join('')
      : '';

    const printWindow = window.open('', '_blank');
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>Financial Summary</title>
        <style>
          body { font-family: Arial, sans-serif; padding: 20px; }
          .header { text-align: center; margin-bottom: 30px; border-bottom: 2px solid #14b8a6; padding-bottom: 10px; }
          .header img { height: 80px; margin-bottom: 10px; }
          .header h1 { color: #14b8a6; margin: 10px 0; }
          .header .tagline { color: #666; font-size: 14px; margin: 5px 0; }
          h3 { color: #14b8a6; }
          table { width: 100%; border-collapse: collapse; margin: 20px 0; }
          th, td { border: 1px solid #ddd; padding: 10px; text-align: left; }
          th { background: #e6f7f4; color: #000; border-bottom: 2px solid #14b8a6; }
          .grand-total { background: #e6f7f4; color: #000; font-weight: bold; font-size: 16px; }
          .footer { margin-top: 50px; text-align: center; color: #666; font-size: 12px; }
          @media print { button { display: none; } }
        </style>
      </head>
      <body>
        <div class="header">
          <img src="/logo.png" alt="Tatva Ayurved" onerror="this.style.display='none'">
          <h1>Tatva Ayurved</h1>
          <p class="tagline">Ayurveda for Health &amp; Happiness</p>
          <p style="margin: 5px 0; font-size: 12px;">Financial Summary</p>
        </div>

        <p><strong>Period:</strong> ${rangeLabel}</p>
        <p><strong>Generated on:</strong> ${new Date().toLocaleString('en-IN')}</p>

        <h3>Revenue</h3>
        <table>
          <tr><td>OP Revenue</td><td style="text-align:right;">${fmt(summary.opRevenue)}</td></tr>
          <tr><td>IP Revenue</td><td style="text-align:right;">${fmt(summary.ipRevenue)}</td></tr>
          <tr><td>Medicine Sales</td><td style="text-align:right;">${fmt(summary.medicineRevenue)}</td></tr>
          <tr class="grand-total"><td>Total Revenue</td><td style="text-align:right;">${fmt(summary.totalRevenue)}</td></tr>
        </table>

        <h3>Expenses</h3>
        <table>
          <tr><td>Medicine Purchase</td><td style="text-align:right;">${fmt(summary.medicinePurchaseExpense)}</td></tr>
          <tr><td>Mess Expense</td><td style="text-align:right;">${fmt(summary.messExpense)}</td></tr>
          <tr><td>Salaries</td><td style="text-align:right;">${fmt(summary.salaryExpense)}</td></tr>
          ${otherExpenseRows}
          <tr class="grand-total"><td>Total Expenses</td><td style="text-align:right;">${fmt(summary.totalExpenses)}</td></tr>
        </table>

        <h3>Net Profit</h3>
        <table>
          <tr class="grand-total"><td>Net Profit</td><td style="text-align:right;">${fmt(summary.netProfit)}</td></tr>
        </table>

        ${spansMultipleMonths ? `
          <h3>Monthly Breakdown</h3>
          <table>
            <thead>
              <tr><th>Month</th><th>Revenue</th><th>Expenses</th><th>Net</th></tr>
            </thead>
            <tbody>${monthlyRows}</tbody>
          </table>
        ` : ''}

        <div class="footer">
          <p>Thank you for choosing Tatva Ayurved Hospital</p>
          <p>This is a computer-generated financial summary</p>
        </div>

        <div style="text-align: center; margin-top: 20px;">
          <button onclick="window.print()" style="padding: 10px 30px; background: #14b8a6; color: white; border: none; border-radius: 5px; cursor: pointer; font-size: 16px;">
            Print
          </button>
        </div>
      </body>
      </html>
    `);
    printWindow.document.close();
  };

  if (loading) {
    return (
      <div className="p-6 flex items-center justify-center h-full">
        <RefreshCw className="w-8 h-8 text-teal-600 animate-spin" />
      </div>
    );
  }

  const summaryCards = [
    { label: 'Total Revenue', value: summary.totalRevenue, color: 'text-green-600' },
    { label: 'Total Expenses', value: summary.totalExpenses, color: 'text-red-600' },
    { label: 'Net Profit', value: summary.netProfit, color: summary.netProfit >= 0 ? 'text-teal-600' : 'text-red-600' }
  ];

  const revenueSplit = [
    { label: 'OP Revenue', value: summary.opRevenue },
    { label: 'IP Revenue', value: summary.ipRevenue },
    { label: 'Medicine Sales', value: summary.medicineRevenue }
  ];

  const otherExpenseTotal = Object.values(summary.otherExpenseByCategory).reduce((s, v) => s + v, 0);
  const expenseSplit = [
    { label: 'Medicine Purchase', value: summary.medicinePurchaseExpense },
    { label: 'Mess', value: summary.messExpense },
    { label: 'Salaries', value: summary.salaryExpense },
    { label: 'Other', value: otherExpenseTotal }
  ];

  return (
    <div className="p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-2">
          <IndianRupee className="w-7 h-7 text-teal-600" />
          <h1 className="text-2xl font-bold text-gray-800">Financials</h1>
        </div>
        <div className="w-full bg-blue-50 border border-blue-200 rounded-xl p-4 flex flex-wrap items-center gap-3 text-sm text-blue-900 order-last">
          <Calendar className="w-5 h-5 text-blue-600 shrink-0" />
          <span className="flex-1 min-w-[16rem]">
            {startDate
              ? <>Financials counts invoices, medicine sales, purchases and expenses from <strong>{new Date(startDate + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</strong> onwards. Earlier entries are not deleted — they are only left out of this page.{new Date(startDate + 'T00:00:00') > new Date() ? ' Nothing will show here until that date.' : ''}</>
              : <>Financials is counting <strong>all dates</strong> (no start date set).</>}
          </span>
          {isAdmin ? (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={startDateDraft}
                onChange={(e) => setStartDateDraft(e.target.value)}
                className="px-3 py-1.5 border border-blue-300 rounded-lg bg-white text-gray-800"
              />
              <button
                onClick={() => saveStartDate(startDateDraft)}
                disabled={savingStartDate || startDateDraft === startDate}
                className="px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
              >
                Save start date
              </button>
              {startDate && (
                <button
                  onClick={() => saveStartDate('')}
                  disabled={savingStartDate}
                  className="px-3 py-1.5 border border-blue-300 text-blue-800 rounded-lg hover:bg-blue-100 disabled:opacity-50"
                >
                  Show all dates
                </button>
              )}
            </div>
          ) : (
            <span className="text-xs text-blue-700">Only an admin can change this date.</span>
          )}
          {isAdmin && plStartDate !== undefined && (
            <div className="w-full flex flex-wrap items-center gap-2 border-t border-blue-200 pt-3">
              <span className="flex-1 min-w-[16rem]">
                The <strong>P&amp;L Statement</strong> has its own start date
                {plStartDate ? <>, currently <strong>{new Date(plStartDate + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}</strong></> : <>, currently <strong>all dates</strong></>}.
                Keep it the same as the Financials date so the two agree.
              </span>
              <input
                type="date"
                value={plDraft}
                onChange={(e) => setPlDraft(e.target.value)}
                className="px-3 py-1.5 border border-blue-300 rounded-lg bg-white text-gray-800"
              />
              <button
                onClick={() => savePlStartDate(plDraft)}
                disabled={savingPl || plDraft === plStartDate}
                className="px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
              >
                Save P&amp;L start date
              </button>
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'this-month', label: 'This Month' },
            { id: 'last-month', label: 'Last Month' },
            { id: 'this-year', label: 'This Year' },
            { id: 'custom', label: 'Custom' }
          ].map((opt) => (
            <button
              key={opt.id}
              onClick={() => setRangeMode(opt.id)}
              className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                rangeMode === opt.id ? 'bg-teal-600 text-white' : 'bg-white text-gray-600 border border-gray-300 hover:bg-gray-50'
              }`}
            >
              {opt.label}
            </button>
          ))}
          {rangeMode === 'custom' && (
            <div className="flex items-center gap-2 bg-white border border-gray-300 rounded-lg px-3 py-1.5">
              <Calendar className="w-4 h-4 text-gray-400" />
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="text-sm outline-none"
              />
              <span className="text-gray-400">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="text-sm outline-none"
              />
            </div>
          )}
          <button
            onClick={handlePrintSummary}
            className="flex items-center gap-2 px-4 py-2 bg-teal-600 text-white rounded-lg text-sm font-medium hover:bg-teal-700"
          >
            <Printer className="w-4 h-4" />
            Print Summary
          </button>
        </div>
      </div>

      <p className="text-sm text-gray-500 mb-4">
        {selectedRange[0].toLocaleDateString('en-IN')} - {selectedRange[1].toLocaleDateString('en-IN')}
      </p>

      {rawData && <RecordsToCheck {...rawData.toCheck} />}

      {/* Summary cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        {summaryCards.map((c) => (
          <div key={c.label} className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
            <p className="text-sm text-gray-500">{c.label}</p>
            <p className={`text-2xl font-bold mt-1 ${c.color}`}>{fmt(c.value)}</p>
          </div>
        ))}
      </div>

      {/* Revenue / Expense split */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
          <h3 className="text-sm font-semibold text-gray-700 mb-3">Revenue Split</h3>
          {revenueSplit.map((r) => (
            <div key={r.label} className="flex justify-between py-1.5 text-sm border-b border-gray-100 last:border-0">
              <span className="text-gray-600">{r.label}</span>
              <span className="font-medium text-gray-800">{fmt(r.value)}</span>
            </div>
          ))}
        </div>
        <div className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
          <h3 className="text-sm font-semibold text-gray-700 mb-3">Expense Split</h3>
          {expenseSplit.map((r) => (
            <div key={r.label} className="flex justify-between py-1.5 text-sm border-b border-gray-100 last:border-0">
              <span className="text-gray-600">{r.label}</span>
              <span className="font-medium text-gray-800">{fmt(r.value)}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Monthly ledger */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-200">
          <h3 className="text-sm font-semibold text-gray-700">Monthly Ledger</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr className="text-left text-gray-500">
                <th className="px-4 py-3 font-medium"></th>
                <th className="px-4 py-3 font-medium">Month</th>
                <th className="px-4 py-3 font-medium text-right">OP Revenue</th>
                <th className="px-4 py-3 font-medium text-right">IP Revenue</th>
                <th className="px-4 py-3 font-medium text-right">Medicine Revenue</th>
                <th className="px-4 py-3 font-medium text-right">Total Revenue</th>
                <th className="px-4 py-3 font-medium text-right">Total Expenses</th>
                <th className="px-4 py-3 font-medium text-right">Net</th>
              </tr>
            </thead>
            <tbody>
              {monthlyLedger.map((m) => {
                const isExpanded = expandedMonth === m.key;
                const medicineRevenue = m.totals.medicineRevenue;
                const otherExp = Object.values(m.totals.otherExpenseByCategory).reduce((s, v) => s + v, 0);
                return (
                  <React.Fragment key={m.key}>
                    <tr
                      onClick={() => setExpandedMonth(isExpanded ? null : m.key)}
                      className="border-t border-gray-100 hover:bg-gray-50 cursor-pointer"
                    >
                      <td className="px-4 py-3 text-gray-400">
                        {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                      </td>
                      <td className="px-4 py-3 font-medium text-gray-800">{m.label}</td>
                      <td className="px-4 py-3 text-right">{fmt(m.totals.opRevenue)}</td>
                      <td className="px-4 py-3 text-right">{fmt(m.totals.ipRevenue)}</td>
                      <td className="px-4 py-3 text-right">{fmt(medicineRevenue)}</td>
                      <td className="px-4 py-3 text-right font-semibold text-green-600">{fmt(m.totals.totalRevenue)}</td>
                      <td className="px-4 py-3 text-right font-semibold text-red-600">{fmt(m.totals.totalExpenses)}</td>
                      <td className={`px-4 py-3 text-right font-semibold ${m.totals.netProfit >= 0 ? 'text-teal-600' : 'text-red-600'}`}>
                        {fmt(m.totals.netProfit)}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-gray-50">
                        <td></td>
                        <td colSpan={7} className="px-4 py-4">
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                            <div>
                              <p className="text-xs font-semibold text-gray-500 uppercase mb-2">Revenue</p>
                              <div className="text-sm space-y-1">
                                <div className="flex justify-between"><span>OP Revenue</span><span>{fmt(m.totals.opRevenue)}</span></div>
                                <div className="flex justify-between"><span>IP Revenue</span><span>{fmt(m.totals.ipRevenue)}</span></div>
                                <div className="flex justify-between"><span>Medicine Sales</span><span>{fmt(medicineRevenue)}</span></div>
                              </div>
                            </div>
                            <div>
                              <p className="text-xs font-semibold text-gray-500 uppercase mb-2">Expenses</p>
                              <div className="text-sm space-y-1">
                                <div className="flex justify-between"><span>Medicine Purchase</span><span>{fmt(m.totals.medicinePurchaseExpense)}</span></div>
                                <div className="flex justify-between"><span>Mess</span><span>{fmt(m.totals.messExpense)}</span></div>
                                <div className="flex justify-between"><span>Salaries</span><span>{fmt(m.totals.salaryExpense)}</span></div>
                                {Object.entries(m.totals.otherExpenseByCategory).map(([cat, amt]) => (
                                  <div key={cat} className="flex justify-between">
                                    <span>{cat.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())}</span>
                                    <span>{fmt(amt)}</span>
                                  </div>
                                ))}
                                {otherExp === 0 && Object.keys(m.totals.otherExpenseByCategory).length === 0 && null}
                              </div>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
              {monthlyLedger.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-gray-400">
                    No financial data found yet
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

export default Financials;
