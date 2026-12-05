// Database writes for money: receiving payments and advances, paying suppliers
// and salaries, and cancelling records. Anything that reads and then changes a
// balance runs in a transaction, so two people cannot collect the same bill.
import { addDoc, collection, doc, runTransaction, updateDoc, increment } from 'firebase/firestore';
import { db } from './firebase';
import { getCurrentUser, expenseSnapshot } from './expenses';
import {
  ADVANCE_MODE, activePayments, advanceBalance, billDue, billPaid, billStatus, checkAmount,
  expenseDue, isCancelled, money, newId,
} from './payments';

const stamp = () => {
  const user = getCurrentUser();
  return { by: user.email || '', byName: user.name || '', role: user.role || '', at: new Date().toISOString() };
};

const cancelledFields = (reason) => {
  const { by, at } = stamp();
  return { cancelled_at: at, cancelled_by: by, cancel_reason: reason.trim() };
};

const read = async (tx, ref, what) => {
  const snap = await tx.get(ref);
  if (!snap.exists()) throw new Error(`That ${what} no longer exists.`);
  return snap.data();
};

const requireLive = (record, what) => {
  if (isCancelled(record)) throw new Error(`That ${what} has already been cancelled.`);
};

const checked = (result) => {
  if (result.error) throw new Error(result.error);
  return result.amount;
};

// ---- Patient bills (collection: 'invoices' or 'medicine_sales') ------------

export const receiveBillPayment = (collectionName, id, { amount, mode, date, note = '' }) =>
  runTransaction(db, async (tx) => {
    const ref = doc(db, collectionName, id);
    const bill = await read(tx, ref, 'bill');
    requireLive(bill, 'bill');
    const value = checked(checkAmount(amount, billDue(bill), 'amount received'));
    const { by, at } = stamp();
    const payments = [...(bill.payments || []), { id: newId(), date, mode, amount: value, note, by, at }];
    tx.update(ref, { payments, status: billStatus({ ...bill, payments }) });
  });

// Cancels a bill. Money already received on it is recorded as returned (by
// `refundMode`, today); anything settled from an advance goes back to the
// advance. Medicine sales put their stock back.
export const cancelBill = (collectionName, id, { reason, refundMode, refundDate }) =>
  runTransaction(db, async (tx) => {
    const ref = doc(db, collectionName, id);
    const bill = await read(tx, ref, 'bill');
    requireLive(bill, 'bill');

    const fromAdvance = (bill.payments || []).filter(p => p.mode === ADVANCE_MODE);
    const advances = [];
    for (const advanceId of new Set(fromAdvance.map(p => p.advance_id))) {
      const advanceRef = doc(db, 'patient_advances', advanceId);
      const snap = await tx.get(advanceRef);
      if (snap.exists()) advances.push({ ref: advanceRef, data: snap.data() });
    }
    const stock = [];
    if (collectionName === 'medicine_sales') {
      const sold = new Map();
      (bill.items || []).forEach(item => {
        const qty = parseFloat(item.quantity) || 0;
        if (item.inventory_id && qty > 0) sold.set(item.inventory_id, (sold.get(item.inventory_id) || 0) + qty);
      });
      for (const [inventoryId, qty] of sold) {
        const itemRef = doc(db, 'inventory', inventoryId);
        // A medicine since removed from the inventory has no stock to restore.
        if ((await tx.get(itemRef)).exists()) stock.push({ ref: itemRef, qty });
      }
    }

    const returned = money(billPaid(bill) - fromAdvance.reduce((s, p) => s + p.amount, 0));
    tx.update(ref, {
      ...cancelledFields(reason),
      status: 'cancelled',
      ...(returned > 0 ? { refund_on_cancel: { amount: returned, mode: refundMode, date: refundDate } } : {}),
    });
    advances.forEach(({ ref: advanceRef, data }) => tx.update(advanceRef, {
      applications: (data.applications || []).filter(a => a.bill_id !== id),
    }));
    stock.forEach(({ ref: itemRef, qty }) => tx.update(itemRef, {
      stock_quantity: increment(qty), last_updated: new Date().toISOString(),
    }));
  });

// Saves a new invoice, using up the advances named in `applications`.
export const saveInvoiceWithAdvances = async (invoice, applications) => {
  const ref = doc(collection(db, 'invoices'));
  await runTransaction(db, async (tx) => {
    const advances = [];
    for (const { advanceId, amount } of applications) {
      const advanceRef = doc(db, 'patient_advances', advanceId);
      const advance = await read(tx, advanceRef, 'advance');
      if (amount > advanceBalance(advance)) throw new Error('That advance has changed. Close the invoice and try again.');
      advances.push({ ref: advanceRef, data: advance, amount });
    }
    tx.set(ref, invoice);
    advances.forEach(({ ref: advanceRef, data, amount }) => tx.update(advanceRef, {
      applications: [...(data.applications || []), { bill_id: ref.id, invoice_number: invoice.invoice_number, amount, at: invoice.created_at }],
    }));
  });
  return ref;
};

// ---- Patient advances ------------------------------------------------------

export const addAdvance = ({ patient, amount, mode, date, note = '' }) => {
  const value = checked(checkAmount(amount, Number.MAX_SAFE_INTEGER, 'advance amount'));
  const { by, byName, at } = stamp();
  return addDoc(collection(db, 'patient_advances'), {
    patient_id: patient.firebaseId || patient.id,
    patient_name: `${patient.first_name || ''} ${patient.last_name || ''}`.trim(),
    mrd_number: patient.mrd_number || patient.patient_number || '',
    amount: value, mode, date, note,
    applications: [], refunds: [],
    created_by: by, created_by_name: byName, created_at: at,
  });
};

export const refundAdvance = (id, { amount, mode, date, note = '' }) =>
  runTransaction(db, async (tx) => {
    const ref = doc(db, 'patient_advances', id);
    const advance = await read(tx, ref, 'advance');
    requireLive(advance, 'advance');
    const value = checked(checkAmount(amount, advanceBalance(advance), 'refund'));
    const { by, at } = stamp();
    tx.update(ref, { refunds: [...(advance.refunds || []), { id: newId(), amount: value, mode, date, note, by, at }] });
  });

export const cancelAdvance = (id, { reason }) =>
  runTransaction(db, async (tx) => {
    const ref = doc(db, 'patient_advances', id);
    const advance = await read(tx, ref, 'advance');
    requireLive(advance, 'advance');
    if ((advance.applications || []).length || (advance.refunds || []).length) {
      throw new Error('Part of this advance has been used or refunded, so it cannot be cancelled.');
    }
    tx.update(ref, cancelledFields(reason));
  });

// ---- Expenses, supplier payments and salaries ------------------------------

const logExpense = (tx, action, expenseId, expense, extra = {}) => {
  const { by, byName, role, at } = stamp();
  tx.set(doc(collection(db, 'expense_audit_log')), {
    action, expense_id: expenseId, by_email: by, by_name: byName, by_role: role, at,
    snapshot: expenseSnapshot(expense), ...extra,
  });
};

export const payExpense = (id, { amount, mode, date, note = '' }) =>
  runTransaction(db, async (tx) => {
    const ref = doc(db, 'expenses', id);
    const expense = await read(tx, ref, 'expense');
    requireLive(expense, 'expense');
    const value = checked(checkAmount(amount, expenseDue(expense), 'payment'));
    const { by, at } = stamp();
    tx.update(ref, { payments: [...(expense.payments || []), { id: newId(), amount: value, mode, date, note, by, at }] });
    logExpense(tx, 'paid', id, expense, { changes: [{ field: 'payment', label: 'Paid', from: '', to: `${value} (${mode}, ${date})` }] });
  });

// For a payment entered by mistake: the amount becomes due again.
export const reverseExpensePayment = (id, paymentId, { reason }) =>
  runTransaction(db, async (tx) => {
    const ref = doc(db, 'expenses', id);
    const expense = await read(tx, ref, 'expense');
    requireLive(expense, 'expense');
    const payment = activePayments(expense.payments).find(p => p.id === paymentId);
    if (!payment) throw new Error('That payment has already been reversed.');
    const { by, at } = stamp();
    tx.update(ref, {
      payments: expense.payments.map(p => (p.id === paymentId
        ? { ...p, reversed_at: at, reversed_by: by, reverse_reason: reason.trim() }
        : p)),
    });
    logExpense(tx, 'reversed', id, expense, {
      reason: `${payment.amount} (${payment.mode}, ${payment.date}): ${reason.trim()}`,
    });
  });

// A cancelled salary expense puts its payslip back to pending.
export const cancelExpense = (id, { reason }) =>
  runTransaction(db, async (tx) => {
    const ref = doc(db, 'expenses', id);
    const expense = await read(tx, ref, 'expense');
    requireLive(expense, 'expense');
    if (expense.grn) throw new Error('This expense belongs to a purchase receipt and cannot be cancelled here.');
    if (activePayments(expense.payments).length) throw new Error('Reverse the payments on this expense before cancelling it.');
    const payslipRef = expense.payroll_id ? doc(db, 'hr_payroll', expense.payroll_id) : null;
    const hasPayslip = payslipRef ? (await tx.get(payslipRef)).exists() : false;
    tx.update(ref, cancelledFields(reason));
    if (hasPayslip) tx.update(payslipRef, { status: 'pending', paidOn: null, expense_id: null, payment_mode: null });
    logExpense(tx, 'cancelled', id, expense, { reason: reason.trim() });
  });

// Marks a payslip paid and records the money in Expenses in the same step.
// `alreadyEntered` is for a salary someone has typed into Expenses already.
export const paySalary = (payslipId, { mode, date, alreadyEntered = false }) =>
  runTransaction(db, async (tx) => {
    const payslipRef = doc(db, 'hr_payroll', payslipId);
    const payslip = await read(tx, payslipRef, 'payslip');
    if (payslip.status === 'paid') throw new Error('This salary is already marked paid.');
    const done = { status: 'paid', paidOn: date, payment_mode: mode };
    if (alreadyEntered) {
      tx.update(payslipRef, { ...done, expense_entered_separately: true });
      return { ...done, expense_entered_separately: true };
    }
    // One fixed id per payslip, so it can never be paid into Expenses twice.
    const expenseRef = doc(db, 'expenses', `payroll_${payslipId}`);
    const { by, byName, at } = stamp();
    const expense = {
      date, category: 'salary', amount: money(payslip.netSalary), payment_mode: mode,
      description: `Salary ${payslip.month} — ${payslip.employeeName || ''}`,
      vendor: payslip.employeeName || '', invoice: '',
      payroll_id: payslipId, created_by: by, created_by_name: byName, created_at: at,
    };
    tx.set(expenseRef, expense);
    tx.update(payslipRef, { ...done, expense_id: expenseRef.id });
    logExpense(tx, 'created', expenseRef.id, expense);
    return { ...done, expense_id: expenseRef.id };
  });

// ---- Mess expenses and cash book receipts ----------------------------------

export const cancelRecord = (collectionName, id, { reason }) =>
  updateDoc(doc(db, collectionName, id), cancelledFields(reason));
