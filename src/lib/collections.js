// Money actually received from patients, and given back to them, on the date it
// moved. This is not the same as income: the Profit & Loss counts what was
// billed, this counts what was paid. Pure functions only.
//
//   in    payments on invoices and medicine bills, and advances received
//   out   money returned when a bill is cancelled, and advance refunds
//
// Settling a bill from an advance moves no money (it was counted when the
// advance came in). A cancelled bill keeps the receipt and shows the return, so
// the days already counted do not change. A cancelled advance was an entry
// mistake and is left out altogether.
import { ADVANCE_MODE, activePayments, isCancelled, isFailed, money } from './payments.js';
import { dayKey } from './accounts.js';

export const SOURCES = [
  { id: 'op', label: 'OP bills' },
  { id: 'ip', label: 'IP bills' },
  { id: 'registration', label: 'Registration' },
  { id: 'medicine', label: 'Medicine sales' },
  { id: 'advance', label: 'Advances' },
];

export const MODES = ['Cash', 'Card', 'UPI', 'Bank Transfer', 'Cheque', 'Other'];

const MODE_NAMES = {
  '': 'Cash', cash: 'Cash', card: 'Card', upi: 'UPI',
  bank: 'Bank Transfer', 'bank transfer': 'Bank Transfer', neft: 'Bank Transfer', rtgs: 'Bank Transfer', imps: 'Bank Transfer',
  cheque: 'Cheque', check: 'Cheque',
};
export const modeName = (mode) => MODE_NAMES[String(mode || '').trim().toLowerCase()] || 'Other';

const invoiceSource = (i) => {
  if (i.is_registration_invoice) return 'registration';
  return i.invoice_type === 'IP' ? 'ip' : 'op';
};

// Bills saved before payments were tracked count as paid in full on the bill
// date, unless they were marked as credit.
const billReceipts = (bill, billDate) => {
  if (Array.isArray(bill.payments)) {
    return activePayments(bill.payments)
      .filter(p => p.mode !== ADVANCE_MODE)
      .map(p => ({ date: dayKey(p.date), mode: p.mode, amount: money(p.amount), at: p.at }));
  }
  const mode = String(bill.payment_mode || '');
  if (mode.toLowerCase() === 'credit') return [];
  return [{ date: billDate, mode, amount: money(bill.total_amount), at: bill.created_at }];
};

// Every movement as { key, date, source, mode, amount, party, number, kind, at };
// amount is negative for money given back. Oldest first.
export const patientMoney = ({ invoices = [], medicineSales = [], advances = [] }) => {
  const rows = [];
  const add = (row) => {
    if (row.date && row.amount !== 0) rows.push({ ...row, mode: modeName(row.mode), at: row.at || '' });
  };

  const addBill = (bill, source, party, number, billDate, prefix) => {
    const received = billReceipts(bill, billDate);
    received.forEach((p, n) => add({ ...p, key: `${prefix}-${bill.id}-${n}`, kind: 'receipt', source, party, number }));
    const back = bill.refund_on_cancel;
    if (isCancelled(bill) && back) {
      add({
        key: `${prefix}-${bill.id}-back`, kind: 'returned', source, party, number,
        date: dayKey(back.date), mode: back.mode, amount: -money(back.amount), at: bill.cancelled_at,
      });
    }
  };

  invoices.forEach(i => addBill(i, invoiceSource(i), i.patient_name || '', i.invoice_number || '',
    dayKey(i.invoice_date || i.created_at), 'inv'));
  medicineSales.forEach(s => addBill(s, 'medicine', s.customer_name || '', s.bill_number || '',
    dayKey(s.sale_date || s.created_at), 'med'));

  advances.filter(a => !isCancelled(a) && !isFailed(a)).forEach(a => {
    const base = { source: 'advance', party: a.patient_name || '', number: a.mrd_number || '' };
    add({ ...base, key: `adv-${a.id}`, kind: 'receipt', date: dayKey(a.date), mode: a.mode, amount: money(a.amount), at: a.created_at });
    (a.refunds || []).forEach((r, n) => add({
      ...base, key: `adv-${a.id}-r${n}`, kind: 'returned', date: dayKey(r.date), mode: r.mode, amount: -money(r.amount), at: r.at,
    }));
  });

  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at) || a.key.localeCompare(b.key));
};

export const between = (rows, from, to) => rows.filter(r => (!from || r.date >= from) && (!to || r.date <= to));

// { received, returned, net, bySource: {id: net}, byMode: {name: net} }
export const collectionTotals = (rows) => {
  const t = { received: 0, returned: 0, net: 0, bySource: {}, byMode: {} };
  SOURCES.forEach(s => { t.bySource[s.id] = 0; });
  MODES.forEach(m => { t.byMode[m] = 0; });
  rows.forEach(({ source, mode, amount }) => {
    if (amount > 0) t.received = money(t.received + amount);
    else t.returned = money(t.returned - amount);
    t.net = money(t.net + amount);
    t.bySource[source] = money(t.bySource[source] + amount);
    t.byMode[mode] = money(t.byMode[mode] + amount);
  });
  return t;
};
