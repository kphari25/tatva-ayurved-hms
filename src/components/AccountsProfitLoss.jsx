// Profit & Loss for a financial year (April to March) or one of its months,
// beside the period before it, from the same calculation as the older P&L
// Statement and Financials pages (lib/accounts.js).
import React, { useEffect, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import * as XLSX from 'xlsx';
import { linesBetween, profitLossLines, profitLossTotals } from '../lib/accounts';
import { getPLStartDate } from '../lib/appSettings';
import { categoryLabel } from '../lib/expenses';
import { escapeHtml } from '../lib/escapeHtml';
import { addDaysToDateString, formatDateOnly, todayLocalDateStr } from '../lib/formatDate';
import {
  financialYearOf, financialYearLabel, financialYearRange, financialYearMonths,
  monthRange, monthLabel, previousMonth, yearBefore,
} from '../lib/financialYear';
import { inputCls, rupees } from './accountsShared';

const label = (category) => (category === 'mess' ? 'Mess' : categoryLabel(category));

// The statement as rows of [text, amount, earlier amount, style].
const statement = (now, before) => {
  const categories = [...new Set([...Object.keys(now.byCategory), ...Object.keys(before.byCategory)])]
    .sort((a, b) => (now.byCategory[b] || 0) - (now.byCategory[a] || 0));
  return [
    ['Income', null, null, 'head'],
    ['OP bills', now.income.op, before.income.op],
    ['IP bills', now.income.ip, before.income.ip],
    ['Medicine sales', now.income.medicine, before.income.medicine],
    ['Total income', now.totalIncome, before.totalIncome, 'total'],
    ['Medicines purchased', now.cost, before.cost],
    ['Gross profit', now.grossProfit, before.grossProfit, 'total'],
    ['Expenses', null, null, 'head'],
    ...categories.map(c => [label(c), now.byCategory[c] || 0, before.byCategory[c] || 0]),
    ['Total expenses', now.totalExpenses, before.totalExpenses, 'total'],
    ['Net profit', now.netProfit, before.netProfit, 'net'],
  ];
};

const printStatement = (title, headings, rows) => {
  const cell = (v) => (v === null ? '' : escapeHtml(rupees(v)));
  const html = `<!doctype html><html><head><title>${escapeHtml(title)}</title><style>
    body{font-family:Arial,sans-serif;font-size:12px;margin:24px}h1{font-size:18px;margin:0}h2{font-size:13px;font-weight:normal;margin:4px 0 16px}
    table{width:100%;border-collapse:collapse}td,th{padding:5px 4px;border-bottom:1px solid #ccc;text-align:right}
    td:first-child,th:first-child{text-align:left}.head td{font-weight:bold;padding-top:12px}.total td,.net td{font-weight:bold}.net td{border-top:2px solid #000}
  </style></head><body><h1>Tatva Ayurved</h1><h2>${escapeHtml(title)}</h2><table>
    <tr>${headings.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr>
    ${rows.map(([text, a, b, style = '']) => `<tr class="${style}"><td>${escapeHtml(text)}</td><td>${cell(a)}</td><td>${cell(b)}</td></tr>`).join('')}
  </table></body></html>`;
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  document.body.appendChild(frame);
  frame.contentDocument.open();
  frame.contentDocument.write(html);
  frame.contentDocument.close();
  frame.contentWindow.focus();
  frame.contentWindow.print();
  setTimeout(() => frame.remove(), 60000);
};

const AccountsProfitLoss = ({ data }) => {
  const today = todayLocalDateStr();
  const [year, setYear] = useState(financialYearOf(today));
  const [month, setMonth] = useState(''); // '' = the whole year
  const [start, setStart] = useState(null);

  useEffect(() => { getPLStartDate().then(setStart); }, []);
  if (start === null) return <p className="text-gray-500">Loading…</p>;

  const lines = profitLossLines({
    invoices: data.invoices, medicineSales: data.medicine_sales, expenses: data.expenses,
    messExpenses: data.mess_expenses, inventory: data.inventory,
    internalUse: data.internal_use_bills, usage: data.inventory_usage,
  }, start);
  const years = [...new Set([financialYearOf(today), ...lines.map(l => financialYearOf(l.date))])].sort((a, b) => b - a);
  const totalsFor = (from, to) => profitLossTotals(linesBetween(lines, from, to));

  const { from, to } = month ? monthRange(month) : financialYearRange(year);
  const end = to > today ? today : to;
  const running = end < to;
  // The period before: the month before, or the year before. While the period is
  // still running, only the same stretch of the earlier one is compared.
  let priorFrom;
  let priorTo;
  if (month) {
    const prior = monthRange(previousMonth(month));
    priorFrom = prior.from;
    const sameDay = `${priorFrom.slice(0, 8)}${end.slice(8)}`;
    priorTo = running && sameDay < prior.to ? sameDay : prior.to;
  } else {
    priorFrom = yearBefore(from);
    priorTo = running ? yearBefore(end) : yearBefore(to);
  }

  const periodName = month ? monthLabel(month) : `Year ${financialYearLabel(year)}`;
  const priorName = month ? monthLabel(previousMonth(month)) : `Year ${financialYearLabel(year - 1)}`;
  const priorHasBooks = !start || priorTo >= start;
  const rows = statement(totalsFor(from, end), totalsFor(priorFrom, priorTo))
    .map(([text, a, b, style]) => [text, a, priorHasBooks ? b : null, style]);
  const title = `Profit & Loss: ${periodName} (${formatDateOnly(start > from ? start : from)} to ${formatDateOnly(end)})`;
  const priorNote = [running && 'same days', start > priorFrom && `only from ${formatDateOnly(start)}`].filter(Boolean).join(', ');
  const headings = ['', periodName, priorHasBooks
    ? `${priorName}${priorNote && ` (${priorNote})`}`
    : `${priorName} (before the books)`];

  const monthly = financialYearMonths(year)
    .filter(key => key <= today.slice(0, 7) && (!start || monthRange(key).to >= start))
    .map(key => ({ key, t: totalsFor(monthRange(key).from, monthRange(key).to) }));

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[title], headings, ...rows.map(([text, a, b]) => [text, a, b])]), 'Profit & Loss');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Month', 'Income', 'Medicines purchased', 'Expenses', 'Net profit'],
      ...monthly.map(({ key, t }) => [monthLabel(key), t.totalIncome, t.cost, t.totalExpenses, t.netProfit]),
    ]), 'Month by month');
    XLSX.writeFile(wb, `Profit_Loss_${month || financialYearLabel(year)}.xlsx`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <select value={year} onChange={(e) => { setYear(Number(e.target.value)); setMonth(''); }} className={inputCls} aria-label="Financial year">
          {years.map(fy => <option key={fy} value={fy}>April {fy} – March {fy + 1}</option>)}
        </select>
        <select value={month} onChange={(e) => setMonth(e.target.value)} className={inputCls} aria-label="Period">
          <option value="">Whole year</option>
          {financialYearMonths(year).filter(key => key <= today.slice(0, 7)).map(key => <option key={key} value={key}>{monthLabel(key)}</option>)}
        </select>
        <div className="ml-auto flex gap-3">
          <button onClick={() => printStatement(title, headings, rows)} className="px-4 py-2 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 flex items-center gap-2">
            <Printer className="w-4 h-4" /> Print
          </button>
          <button onClick={exportExcel} className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2">
            <Download className="w-4 h-4" /> Excel
          </button>
        </div>
      </div>

      {start > from && (
        <p className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-800">
          The books start on {formatDateOnly(start)}, so entries from {formatDateOnly(from)} to {formatDateOnly(addDaysToDateString(start, -1))} are not counted.
          The date is changed on the P&amp;L Statement page.
        </p>
      )}

      <div className="bg-white rounded-xl shadow-md p-6 overflow-x-auto">
        <h2 className="text-lg font-bold mb-3">{title}</h2>
        <table className="w-full max-w-3xl text-sm">
          <thead>
            <tr className="text-gray-600 border-b">
              {headings.map((h, n) => <th key={n} className={`py-2 ${n ? 'text-right pl-3' : 'text-left'}`}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(([text, a, b, style], n) => (
              <tr key={n} className={style === 'net' ? 'border-t-2 border-gray-800 font-bold text-base' : style === 'head' ? 'font-bold' : style === 'total' ? 'border-b font-semibold' : 'border-b'}>
                <td className={`py-1.5 ${style ? '' : 'pl-4'} ${style === 'head' ? 'pt-4' : ''}`}>{text}</td>
                <td className={`py-1.5 pl-3 text-right ${style === 'net' ? (a < 0 ? 'text-red-700' : 'text-green-700') : ''}`}>{a === null ? '' : rupees(a)}</td>
                <td className="py-1.5 pl-3 text-right text-gray-500">{b === null ? '' : rupees(b)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-gray-500">
          Income is what was billed, whether or not it has been paid. Medicines are counted when bought, not when sold.
        </p>
      </div>

      <div className="bg-white rounded-xl shadow-md p-6 overflow-x-auto">
        <h2 className="text-lg font-bold mb-3">Month by month, {financialYearLabel(year)}</h2>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-gray-600 border-b">
              <th className="py-2 text-left">Month</th><th className="py-2 pl-3 text-right">Income</th><th className="py-2 pl-3 text-right">Medicines purchased</th>
              <th className="py-2 pl-3 text-right">Expenses</th><th className="py-2 pl-3 text-right">Net profit</th>
            </tr>
          </thead>
          <tbody>
            {monthly.map(({ key, t }) => (
              <tr key={key} className="border-b last:border-0">
                <td className="py-2"><button onClick={() => setMonth(key)} className="text-teal-700 underline">{monthLabel(key)}</button></td>
                <td className="py-2 pl-3 text-right">{rupees(t.totalIncome)}</td>
                <td className="py-2 pl-3 text-right">{rupees(t.cost)}</td>
                <td className="py-2 pl-3 text-right">{rupees(t.totalExpenses)}</td>
                <td className={`py-2 pl-3 text-right font-semibold ${t.netProfit < 0 ? 'text-red-700' : 'text-green-700'}`}>{rupees(t.netProfit)}</td>
              </tr>
            ))}
            {monthly.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-gray-500">The books had not started in this year</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default AccountsProfitLoss;
