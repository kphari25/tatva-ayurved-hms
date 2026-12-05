// The one Profit & Loss calculation, used by both the P&L Statement and the
// Financials page so they can never disagree.
//
//   Income    patient invoices (OP / IP) and medicine sale bills, as billed
//   Cost      medicines purchased, from the dated stock batches (every way of
//             receiving stock records one; GST-exclusive)
//   Expenses  the Expenses page (salaries included, once paid) and the Mess
//             Expense tracker
//
// Cancelled records are left out. Pure functions only.
import { live } from './payments.js';

const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

// YYYY-MM-DD of a stored value. A full timestamp is read in local time, so an
// early-morning entry in India is not counted on the previous day.
export const dayKey = (value) => {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}($|T)/.test(value) && !value.endsWith('Z')) return value.slice(0, 10);
  const d = typeof value?.toDate === 'function' ? value.toDate() : new Date(value);
  if (isNaN(d)) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const CATEGORY_ALIASES = {
  salaries: 'salary', repairs: 'maintenance', advertising: 'marketing', groceries: 'grocery', miscellaneous: 'misc',
};
const expenseCategory = (value) => {
  const c = String(value || 'other').toLowerCase();
  return CATEGORY_ALIASES[c] || c;
};

const purchaseLines = (inventory) => inventory.flatMap(item => {
  const itemDate = item.purchase_date || item.created_at || item.last_purchase_date || '';
  const itemPrice = num(item.purchase_price ?? item.purchase_rate);
  const batches = Array.isArray(item.batches) ? item.batches : [];
  const purchases = batches.length > 0
    ? batches.map(b => ({
        batch: b.batch_number || '',
        date: b.purchase_date || itemDate,
        qty: num(b.quantity),
        price: num(b.purchase_price ?? itemPrice),
      }))
    : [{ batch: item.batch_number || '', date: itemDate, qty: num(item.stock_quantity), price: itemPrice }];
  return purchases.map(p => ({ ...p, item: item.item_name || '', value: p.qty * p.price })).filter(p => p.value > 0);
});

// Every money line of the business as { date, group, category, amount, record }.
// group: 'income' | 'cost' | 'expense'. Lines dated before `start` are left out.
export const profitLossLines = ({ invoices = [], medicineSales = [], expenses = [], messExpenses = [], inventory = [] }, start = '') => {
  const lines = [];
  const add = (date, group, category, amount, record, source) => {
    if (!date || (start && date < start)) return;
    lines.push({ date, group, category, amount, record, source });
  };

  live(invoices).forEach(i => add(dayKey(i.invoice_date || i.created_at), 'income',
    i.invoice_type === 'IP' ? 'ip' : 'op', num(i.total_amount), i, 'invoice'));
  live(medicineSales).forEach(s => add(dayKey(s.sale_date || s.created_at), 'income',
    'medicine', num(s.total_amount), s, 'sale'));
  purchaseLines(inventory).forEach(p => add(dayKey(p.date), 'cost', 'medicine_purchase', p.value, p, 'purchase'));
  live(messExpenses).forEach(e => add(dayKey(e.date || e.created_at), 'expense', 'mess', num(e.total_amount), e, 'mess'));
  live(expenses).forEach(e => {
    const category = expenseCategory(e.category);
    // Medicine purchases are already counted as cost, from the stock batches.
    if (category === 'medicine_purchase') return;
    add(dayKey(e.date || e.created_at), 'expense', category, num(e.amount), e, 'expense');
  });

  return lines;
};

export const linesBetween = (lines, from, to) => lines.filter(l => (!from || l.date >= from) && (!to || l.date <= to));

export const profitLossTotals = (lines) => {
  const t = { income: { op: 0, ip: 0, medicine: 0 }, byCategory: {}, totalIncome: 0, cost: 0, totalExpenses: 0 };
  lines.forEach(({ group, category, amount }) => {
    if (group === 'income') {
      t.income[category] += amount;
      t.totalIncome += amount;
    } else if (group === 'cost') {
      t.cost += amount;
    } else {
      t.byCategory[category] = (t.byCategory[category] || 0) + amount;
      t.totalExpenses += amount;
    }
  });
  t.grossProfit = t.totalIncome - t.cost;
  t.netProfit = t.grossProfit - t.totalExpenses;
  return t;
};

// Older records that the earlier screens saved wrongly. Listed for review;
// nothing is changed.
export const recordsToCheck = ({ invoices = [], payroll = [] }) => ({
  zeroRegistration: live(invoices).filter(i =>
    i.is_registration_invoice && i.reg_fee_already_paid
    && num(i.registration_fee) > 0 && num(i.total_amount) < num(i.registration_fee)),
  salaryWithoutExpense: payroll.filter(p => p.status === 'paid' && !p.expense_id && !p.expense_entered_separately),
});
