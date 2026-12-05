// Records the earlier screens saved wrongly. A list only: nothing is changed
// from here.
import React, { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Download } from 'lucide-react';
import * as XLSX from 'xlsx';
import { formatDateOnly, todayLocalDateStr } from '../lib/formatDate';
import { formatRupees } from '../lib/payments';

const RecordsToCheck = ({ zeroRegistration, salaryWithoutExpense }) => {
  const [open, setOpen] = useState(false);
  const count = zeroRegistration.length + salaryWithoutExpense.length;
  if (!count) return null;

  const registration = [...zeroRegistration]
    .sort((a, b) => String(a.invoice_date).localeCompare(String(b.invoice_date)))
    .map(i => ({ date: i.invoice_date, number: i.invoice_number || '', name: i.patient_name || '', amount: Number(i.registration_fee) || 0 }));
  const salary = [...salaryWithoutExpense]
    .sort((a, b) => String(a.month).localeCompare(String(b.month)))
    .map(p => ({ month: p.month, name: p.employeeName || '', paidOn: p.paidOn || '', amount: Number(p.netSalary) || 0 }));
  const sum = (list) => list.reduce((s, r) => s + r.amount, 0);

  const download = () => {
    const wb = XLSX.utils.book_new();
    const sheet = (rows, name) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ Note: 'None' }]), name);
    sheet(registration.map(r => ({ Date: r.date, 'Invoice No': r.number, Patient: r.name, 'Registration Fee': r.amount })), 'Registration fees');
    sheet(salary.map(r => ({ Month: r.month, Employee: r.name, 'Paid On': r.paidOn, 'Net Salary': r.amount })), 'Salaries');
    XLSX.writeFile(wb, `Records_to_check_${todayLocalDateStr()}.xlsx`);
  };

  const table = (headers, rows) => (
    <div className="max-h-64 overflow-auto border border-amber-200 rounded-lg bg-white mt-2">
      <table className="w-full text-sm text-gray-800">
        <thead className="bg-amber-50 text-left sticky top-0">
          <tr>{headers.map(h => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((cells, i) => (
            <tr key={i} className="border-t border-amber-100">{cells.map((c, j) => <td key={j} className="px-3 py-1.5">{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-6 text-sm text-amber-900">
      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => setOpen(!open)} className="flex items-center gap-2 font-semibold">
          <AlertTriangle className="w-5 h-5" />
          {count} older record{count === 1 ? '' : 's'} to check
          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>
        <button onClick={download} className="ml-auto flex items-center gap-1 px-3 py-1.5 border border-amber-300 rounded-lg bg-white hover:bg-amber-100">
          <Download className="w-4 h-4" /> Excel
        </button>
      </div>
      {open && (
        <div className="mt-3 space-y-4">
          {registration.length > 0 && (
            <div>
              <p><strong>{registration.length} registration invoice{registration.length === 1 ? '' : 's'} saved as ₹0</strong>, so {formatRupees(sum(registration))} of registration fees is not counted as income. Nothing has been changed.</p>
              {table(['Date', 'Invoice', 'Patient', 'Fee'], registration.map(r => [formatDateOnly(r.date), r.number, r.name, formatRupees(r.amount)]))}
            </div>
          )}
          {salary.length > 0 && (
            <div>
              <p><strong>{salary.length} salar{salary.length === 1 ? 'y' : 'ies'} marked paid before payments were recorded</strong> ({formatRupees(sum(salary))}). Check that each is in Expenses; any that is missing is not counted in Profit &amp; Loss.</p>
              {table(['Month', 'Employee', 'Paid on', 'Net salary'], salary.map(r => [r.month, r.name, r.paidOn ? formatDateOnly(r.paidOn) : '—', formatRupees(r.amount)]))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default RecordsToCheck;
