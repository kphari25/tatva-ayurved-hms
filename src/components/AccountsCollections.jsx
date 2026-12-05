// Money received from patients by day, month or financial year (April to March),
// compared with earlier periods, with each period's receipts underneath.
import React, { useState } from 'react';
import { Download } from 'lucide-react';
import * as XLSX from 'xlsx';
import { todayLocalDateStr, formatDateOnly } from '../lib/formatDate';
import { MODES, SOURCES, between, collectionTotals } from '../lib/collections';
import {
  financialYearOf, financialYearLabel, financialYearRange, financialYearMonths,
  monthRange, monthLabel, previousMonth, yearBefore,
} from '../lib/financialYear';
import { inputCls, rupees } from './accountsShared';

const VIEWS = [['day', 'Daily'], ['month', 'Monthly'], ['year', 'Yearly']];

const change = (now, before) => {
  if (!before) return '—';
  const pct = Math.round(((now - before) / Math.abs(before)) * 100);
  return `${pct > 0 ? '+' : ''}${pct}%`;
};

const AccountsCollections = ({ patientRows }) => {
  const today = todayLocalDateStr();
  const [view, setView] = useState('day');
  const [month, setMonth] = useState(today.slice(0, 7));
  const [year, setYear] = useState(financialYearOf(today));
  const [split, setSplit] = useState('source');
  const [open, setOpen] = useState(null);

  const years = [...new Set([financialYearOf(today), ...patientRows.map(r => financialYearOf(r.date))])].sort((a, b) => b - a);
  const total = (from, to) => collectionTotals(between(patientRows, from, to)).net;

  // Each period: { id, label, from, to, compare } — compare is the figure shown
  // beside it. A period still running is compared with the same stretch before.
  let periods;
  let compareLabel;
  let summary;
  if (view === 'day') {
    const { from, to } = monthRange(month);
    periods = [...new Set(between(patientRows, from, to).map(r => r.date))]
      .map(day => ({ id: day, label: formatDateOnly(day), from: day, to: day }));
    const upTo = month === today.slice(0, 7) ? today.slice(8) : '31';
    const prior = previousMonth(month);
    const lastYear = yearBefore(from).slice(0, 7);
    summary = [
      [monthLabel(month), total(from, to)],
      [`${monthLabel(prior)}${upTo === '31' ? '' : ` (to day ${Number(upTo)})`}`, total(`${prior}-01`, `${prior}-${upTo}`)],
      [`${monthLabel(lastYear)}${upTo === '31' ? '' : ` (to day ${Number(upTo)})`}`, total(`${lastYear}-01`, `${lastYear}-${upTo}`)],
    ];
  } else if (view === 'month') {
    compareLabel = 'Year before';
    periods = financialYearMonths(year)
      .filter(key => key <= today.slice(0, 7))
      .map(key => {
        const { from, to } = monthRange(key);
        const end = to > today ? today : to;
        return { id: key, label: monthLabel(key), from, to, compare: total(yearBefore(from), yearBefore(end)) };
      });
    const { from, to } = financialYearRange(year);
    const end = to > today ? today : to;
    summary = [
      [`Year ${financialYearLabel(year)}`, total(from, to)],
      [`Year ${financialYearLabel(year - 1)}${end < to ? ' (same dates)' : ''}`, total(yearBefore(from), yearBefore(end))],
    ];
  } else {
    compareLabel = 'Year before';
    periods = [...years].reverse().map(fy => {
      const { from, to } = financialYearRange(fy);
      const end = to > today ? today : to;
      return { id: String(fy), label: `${financialYearLabel(fy)}${end < to ? ' (so far)' : ''}`, from, to, compare: total(yearBefore(from), yearBefore(end)) };
    });
  }

  const columns = split === 'source'
    ? SOURCES.map(s => ({ label: s.label, value: (t) => t.bySource[s.id] }))
    : MODES.map(m => ({ label: m, value: (t) => t.byMode[m] }));
  const rows = periods.map(p => ({ ...p, totals: collectionTotals(between(patientRows, p.from, p.to)) }));
  const allRows = rows.flatMap(r => between(patientRows, r.from, r.to));
  const grand = collectionTotals(allRows);
  const selected = rows.find(r => r.id === open);
  const details = selected ? between(patientRows, selected.from, selected.to) : [];

  const exportExcel = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
      ['Period', ...columns.map(c => c.label), 'Total'],
      ...rows.map(r => [r.label, ...columns.map(c => c.value(r.totals)), r.totals.net]),
      ['Total', ...columns.map(c => c.value(grand)), grand.net],
    ]), 'Collections');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(allRows.map(r => ({
      Date: r.date, Number: r.number, Name: r.party, Source: SOURCES.find(s => s.id === r.source)?.label,
      Mode: r.mode, Amount: r.amount, Type: r.kind === 'returned' ? 'Returned' : 'Received',
    }))), 'Receipts');
    const name = view === 'day' ? month : view === 'month' ? financialYearLabel(year) : 'all-years';
    XLSX.writeFile(wb, `Collections_${name}.xlsx`);
  };

  const pick = (setter) => (value) => { setter(value); setOpen(null); };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex rounded-lg border border-gray-300 overflow-hidden bg-white">
          {VIEWS.map(([id, label]) => (
            <button key={id} onClick={() => pick(setView)(id)} className={`px-4 py-2 text-sm ${view === id ? 'bg-teal-600 text-white' : 'hover:bg-gray-50'}`}>{label}</button>
          ))}
        </div>
        {view === 'day' && <input type="month" value={month} max={today.slice(0, 7)} onChange={(e) => e.target.value && pick(setMonth)(e.target.value)} className={inputCls} aria-label="Month" />}
        {view === 'month' && (
          <select value={year} onChange={(e) => pick(setYear)(Number(e.target.value))} className={inputCls} aria-label="Financial year">
            {years.map(fy => <option key={fy} value={fy}>April {fy} – March {fy + 1}</option>)}
          </select>
        )}
        <select value={split} onChange={(e) => setSplit(e.target.value)} className={inputCls} aria-label="Columns">
          <option value="source">By source</option>
          <option value="mode">By mode</option>
        </select>
        <button onClick={exportExcel} className="ml-auto px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2">
          <Download className="w-4 h-4" /> Excel
        </button>
      </div>

      {summary && (
        <div className="grid sm:grid-cols-3 gap-4">
          {summary.map(([label, value], n) => (
            <div key={label} className="bg-white rounded-xl shadow-md p-4">
              <p className="text-sm text-gray-600">{label}</p>
              <p className={`text-2xl font-bold ${n ? 'text-gray-600' : 'text-green-700'}`}>{rupees(value)}</p>
              {n > 0 && <p className="text-xs text-gray-500 mt-1">Change: {change(summary[0][1], value)}</p>}
            </div>
          ))}
        </div>
      )}

      <div className="bg-white rounded-xl shadow-md p-6 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-600 border-b">
              <th className="py-2 pr-3">Period</th>
              {columns.map(c => <th key={c.label} className="py-2 pr-3 text-right">{c.label}</th>)}
              <th className="py-2 pr-3 text-right">Total</th>
              {compareLabel && <th className="py-2 text-right">{compareLabel}</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id} className={`border-b ${open === r.id ? 'bg-teal-50' : ''}`}>
                <td className="py-2 pr-3 whitespace-nowrap">
                  <button onClick={() => setOpen(open === r.id ? null : r.id)} className="text-teal-700 underline">{r.label}</button>
                </td>
                {columns.map(c => <td key={c.label} className="py-2 pr-3 text-right">{rupees(c.value(r.totals))}</td>)}
                <td className="py-2 pr-3 text-right font-semibold">{rupees(r.totals.net)}</td>
                {compareLabel && <td className="py-2 text-right text-gray-500">{r.compare ? `${rupees(r.compare)} (${change(r.totals.net, r.compare)})` : '—'}</td>}
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={columns.length + 3} className="py-8 text-center text-gray-500">No money from patients in this period</td></tr>}
            {rows.length > 0 && (
              <tr className="font-bold">
                <td className="py-2 pr-3">Total</td>
                {columns.map(c => <td key={c.label} className="py-2 pr-3 text-right">{rupees(c.value(grand))}</td>)}
                <td className="py-2 pr-3 text-right">{rupees(grand.net)}</td>
              </tr>
            )}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-gray-500">Money actually received, less money returned. A bill still due is not counted until it is paid. Press a period to see its receipts.</p>
      </div>

      {selected && (
        <div className="bg-white rounded-xl shadow-md p-6 overflow-x-auto">
          <h2 className="text-lg font-bold mb-3">Receipts: {selected.label}</h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-gray-600 border-b">
                <th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Number</th><th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Source</th><th className="py-2 pr-3">Mode</th><th className="py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {details.map(r => (
                <tr key={r.key} className="border-b last:border-0">
                  <td className="py-2 pr-3 whitespace-nowrap">{formatDateOnly(r.date)}</td>
                  <td className="py-2 pr-3 whitespace-nowrap">{r.number || '—'}</td>
                  <td className="py-2 pr-3">{r.party || '—'}</td>
                  <td className="py-2 pr-3">{SOURCES.find(s => s.id === r.source)?.label}{r.kind === 'returned' && ' (returned)'}</td>
                  <td className="py-2 pr-3">{r.mode}</td>
                  <td className={`py-2 text-right ${r.amount < 0 ? 'text-red-700' : ''}`}>{rupees(r.amount)}</td>
                </tr>
              ))}
              {details.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-gray-500">No receipts</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default AccountsCollections;
