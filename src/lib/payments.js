// Who has paid what: patient bills (invoices and medicine sales), supplier
// bills (credit expenses) and patient advances, plus cancelled records. Pure
// functions only — billing.js does the database writes.

export const RECEIPT_MODES = ['Cash', 'Card', 'UPI', 'Bank Transfer', 'Cheque'];
// Part of a bill settled from an advance. The money was counted when the
// advance was received, so it is never counted again.
export const ADVANCE_MODE = 'Advance';

const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};
export const money = (n) => Math.round((num(n) + Number.EPSILON) * 100) / 100;
export const formatRupees = (n) => `₹${money(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// Cancelled records are kept, with who cancelled them and why, and left out of
// every total.
export const isCancelled = (record) => Boolean(record?.cancelled_at);
export const live = (records) => records.filter(r => !isCancelled(r));

// A payment entered by mistake is reversed: kept, with who and why, and counted
// nowhere.
export const isReversed = (payment) => Boolean(payment?.reversed_at);
// A UPI payment is Pending Verification until the accountant checks it against
// the bank, then Verified — or Failed, which counts as money never received.
// Payments without a transaction ID (cash, card, older UPI entries) have none.
export const VERIFICATION_LABELS = { pending: 'Pending Verification', verified: 'Verified', failed: 'Failed' };
export const verificationOf = (payment) => payment?.verification || (payment?.reference ? 'pending' : '');
export const isFailed = (payment) => payment?.verification === 'failed';
export const activePayments = (list) => (list || []).filter(p => !isReversed(p) && !isFailed(p));
export const pendingCount = (list) => (list || []).filter(p => !isReversed(p) && verificationOf(p) === 'pending').length;

const sum = (list) => money(activePayments(list).reduce((total, p) => total + num(p.amount), 0));

// Bills saved before payments were tracked have no `payments` list; they were
// always treated as paid in full, and still are.
export const billPaid = (bill) => (Array.isArray(bill.payments) ? sum(bill.payments) : money(bill.total_amount));
export const billDue = (bill) => (isCancelled(bill) ? 0 : Math.max(0, money(num(bill.total_amount) - billPaid(bill))));
export const billStatus = (bill) => {
  if (isCancelled(bill)) return 'cancelled';
  if (billDue(bill) <= 0) return 'paid';
  return billPaid(bill) > 0 ? 'partial' : 'unpaid';
};
export const STATUS_LABELS = { paid: 'Paid', partial: 'Part paid', unpaid: 'Unpaid', cancelled: 'Cancelled' };

// A supplier (or any other) bill bought on credit is paid off through its
// `payments` list; every other expense was paid when it was entered.
export const isCreditExpense = (e) => String(e.payment_mode || '').toLowerCase() === 'credit';
export const expensePaid = (e) => (isCreditExpense(e) ? sum(e.payments) : money(e.amount));
export const expenseDue = (e) => (isCancelled(e) ? 0 : Math.max(0, money(num(e.amount) - expensePaid(e))));

export const advanceBalance = (advance) => (isCancelled(advance) || isFailed(advance)
  ? 0
  : money(num(advance.amount) - sum(advance.applications) - sum(advance.refunds)));

// A payment being added now. `amount` must be above zero and within `limit`.
// Returns { error } or { amount }.
export const checkAmount = (value, limit, what = 'amount') => {
  const amount = money(value);
  if (!(amount > 0)) return { error: `Enter the ${what}.` };
  if (amount > money(limit)) return { error: `The ${what} cannot be more than ${formatRupees(limit)}.` };
  return { amount };
};

export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

// The money side of a bill at the moment it is saved: any advances used (oldest
// first), then what was received now. Returns { error } or
// { payments, status, applications: [{ advanceId, amount }] }.
export const planNewBill = ({ total, received, mode, date, useAdvance = false, advances = [], user = '', at, reference = '' }) => {
  const payments = [];
  const applications = [];
  let left = money(total);
  if (useAdvance) {
    [...advances]
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))
      .forEach(a => {
        const amount = money(Math.min(left, advanceBalance(a)));
        if (!(amount > 0)) return;
        left = money(left - amount);
        applications.push({ advanceId: a.id, amount });
        payments.push({ id: newId(), date, mode: ADVANCE_MODE, advance_id: a.id, amount, by: user, at });
      });
  }
  // Blank means "everything that is still payable".
  const now = received === '' || received === null || received === undefined ? left : money(received);
  if (now < 0) return { error: 'The amount received cannot be negative.' };
  if (now > left) return { error: `The amount received cannot be more than ${formatRupees(left)}.` };
  if (now > 0) payments.push({ id: newId(), date, mode, amount: now, ...(reference ? { reference, verification: 'pending' } : {}), by: user, at });
  return { payments, applications, status: billStatus({ total_amount: total, payments }) };
};
