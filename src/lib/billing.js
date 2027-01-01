// Database writes for money: receiving payments and advances, paying suppliers
// and salaries, and cancelling records. Anything that reads and then changes a
// balance runs in a transaction, so two people cannot collect the same bill.
import { collection, doc, getDoc, runTransaction, updateDoc, increment } from 'firebase/firestore';
import { db } from './firebase';
import { getCurrentUser, expenseSnapshot } from './expenses';
import {
  ADVANCE_MODE, RECEIPT_MODES, activePayments, advanceBalance, billDue, billPaid, billStatus, checkAmount,
  expenseDue, isCancelled, isFailed, isReversed, money, newId, verificationOf,
} from './payments';
import { uploadPaymentProof } from './paymentProof';
import { checkReference, duplicateReferenceMessage, needsReference, referenceDocId } from './paymentReference';
import { isMlLine } from './saleQty';
import { restore } from './liquidUsage';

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

// ---- UPI transaction IDs and the payment audit trail ----------------------
// A UPI receipt reserves its transaction ID in 'payment_references' (one record
// per ID, so a second entry of the same ID fails), and every money event is
// written to the append-only 'payment_audit_log' in the same transaction.

const partyOf = (kind, bill, id) => (kind === 'medicine_sale'
  ? { patient_id: bill.patient_id || '', patient_name: bill.customer_name || '', mrd_number: bill.mrd_number || '', bill_kind: kind, bill_id: id, bill_number: bill.bill_number || '' }
  : { patient_id: bill.patient_id || '', patient_name: bill.patient_name || '', mrd_number: bill.mrd_number || '', bill_kind: kind, bill_id: id, bill_number: bill.invoice_number || '' });

// Must run before the transaction's first write. Returns what writeReferences needs.
const readReferences = async (tx, payments) => {
  const claims = [];
  for (const payment of payments) {
    if (payment.mode === ADVANCE_MODE || !needsReference(payment.mode)) continue;
    const { reference, error } = checkReference(payment.reference);
    if (error) throw new Error(error);
    if (claims.some(c => c.reference === reference)) throw new Error('The same UPI transaction ID is entered twice.');
    const ref = doc(db, 'payment_references', referenceDocId(reference));
    const snap = await tx.get(ref);
    if (snap.exists() && !snap.data().released) throw new Error(duplicateReferenceMessage(snap.data()));
    claims.push({ ref, reference, payment });
  }
  return claims;
};

// A friendly early check, before a bill number is used up. The transaction in
// the save itself is what actually guarantees an ID is never used twice.
export const assertReferenceFree = async (payments) => {
  for (const payment of payments || []) {
    if (payment.mode === ADVANCE_MODE || !needsReference(payment.mode)) continue;
    const { reference, error } = checkReference(payment.reference);
    if (error) throw new Error(error);
    const snap = await getDoc(doc(db, 'payment_references', referenceDocId(reference)));
    if (snap.exists() && !snap.data().released) throw new Error(duplicateReferenceMessage(snap.data()));
  }
};

const logPayment = (tx, action, details) => {
  const { by, byName, role, at } = stamp();
  tx.set(doc(collection(db, 'payment_audit_log')), { action, ...details, by_email: by, by_name: byName, by_role: role, at });
};

const writeReferences = (tx, claims, party) => {
  const { by, byName, at } = stamp();
  claims.forEach(({ ref, reference, payment }) => tx.set(ref, {
    reference, mode: payment.mode, amount: payment.amount, date: payment.date, payment_id: payment.id,
    verification: payment.verification || 'pending',
    ...party, by_email: by, by_name: byName, created_at: at,
  }));
};

// Records the money received on a new bill: reserves UPI IDs and logs each payment.
const recordReceipts = (tx, claims, payments, party, action) => {
  writeReferences(tx, claims, party);
  payments.filter(p => p.mode !== ADVANCE_MODE).forEach(p => logPayment(tx, action, {
    ...party, amount: p.amount, mode: p.mode, date: p.date, payment_id: p.id, reference: p.reference || '',
  }));
};

const checked = (result) => {
  if (result.error) throw new Error(result.error);
  return result.amount;
};

// ---- Patient bills (collection: 'invoices' or 'medicine_sales') ------------

export const receiveBillPayment = async (collectionName, id, { amount, mode, date, note = '', reference = '', proofFile = null }) => {
  let saved = null;
  await runTransaction(db, async (tx) => {
    const ref = doc(db, collectionName, id);
    const bill = await read(tx, ref, 'bill');
    requireLive(bill, 'bill');
    const value = checked(checkAmount(amount, billDue(bill), 'amount received'));
    const { by, at } = stamp();
    const payment = { id: newId(), date, mode, amount: value, note, ...(needsReference(mode) ? { reference, verification: 'pending' } : {}), by, at };
    const claims = await readReferences(tx, [payment]);
    const payments = [...(bill.payments || []), payment];
    const party = partyOf(collectionName === 'medicine_sales' ? 'medicine_sale' : 'invoice', bill, id);
    tx.update(ref, { payments, status: billStatus({ ...bill, payments }) });
    recordReceipts(tx, claims, [payment], party, 'payment_received');
    saved = payment;
  });
  if (proofFile && saved) await attachProofSafely(collectionName, id, saved.id, proofFile, saved.reference);
};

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
      const sold = new Map(); // inventory id → { bottles, ml }
      (bill.items || []).forEach(item => {
        const qty = parseFloat(item.quantity) || 0;
        if (!item.inventory_id || !(qty > 0)) return;
        const total = sold.get(item.inventory_id) || { bottles: 0, ml: 0 };
        total[isMlLine(item) ? 'ml' : 'bottles'] += qty;
        sold.set(item.inventory_id, total);
      });
      for (const [inventoryId, total] of sold) {
        const itemRef = doc(db, 'inventory', inventoryId);
        // A medicine since removed from the inventory has no stock to restore.
        const snap = await tx.get(itemRef);
        if (snap.exists()) stock.push({ ref: itemRef, data: snap.data(), ...total });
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
    stock.forEach(({ ref: itemRef, data, bottles, ml }) => {
      // ml goes back into the opened bottle; a full bottle's worth is sealed again.
      const back = ml > 0 ? restore(data, ml) : null;
      tx.update(itemRef, {
        ...(back ? { ...back, stock_quantity: back.stock_quantity + bottles } : { stock_quantity: increment(bottles) }),
        last_updated: new Date().toISOString(),
      });
    });
    logPayment(tx, 'bill_cancelled', {
      ...partyOf(collectionName === 'medicine_sales' ? 'medicine_sale' : 'invoice', bill, id),
      amount: billPaid(bill), reason: reason.trim(), refund_mode: returned > 0 ? refundMode : '',
    });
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
    const claims = await readReferences(tx, invoice.payments || []);
    tx.set(ref, invoice);
    recordReceipts(tx, claims, invoice.payments || [], partyOf('invoice', invoice, ref.id), 'payment_received');
    advances.forEach(({ ref: advanceRef, data, amount }) => tx.update(advanceRef, {
      applications: [...(data.applications || []), { bill_id: ref.id, invoice_number: invoice.invoice_number, amount, at: invoice.created_at }],
    }));
  });
  return ref;
};

// ---- Verification, proof and reversal of received payments -----------------
// kind: 'invoices', 'medicine_sales' or 'advance' (an advance is one payment).

const collectionOf = (kind) => (kind === 'advance' ? 'patient_advances' : kind);
const partyKind = (kind) => (kind === 'medicine_sales' ? 'medicine_sale' : kind === 'advance' ? 'advance' : 'invoice');

// The payment inside a record, in the same shape for bills and advances.
const paymentIn = (kind, record, paymentId) => (kind === 'advance'
  ? { id: paymentId, date: record.date, mode: record.mode, amount: record.amount, reference: record.reference, verification: record.verification, proof: record.proof }
  : (record.payments || []).find(p => p.id === paymentId));

const referenceRef = (payment) => (payment?.reference ? doc(db, 'payment_references', referenceDocId(payment.reference)) : null);

// Saves new field values on one payment (and on its transaction-ID record).
const patchPayment = (tx, kind, ref, record, paymentId, fields, refDoc) => {
  if (kind === 'advance') {
    tx.update(ref, fields);
  } else {
    const payments = record.payments.map(p => (p.id === paymentId ? { ...p, ...fields } : p));
    tx.update(ref, { payments, status: billStatus({ ...record, payments }) });
  }
  if (refDoc?.snap?.exists() && !refDoc.snap.data().released) tx.update(refDoc.ref, fields);
};

const loadPayment = async (tx, kind, id, paymentId) => {
  const ref = doc(db, collectionOf(kind), id);
  const record = await read(tx, ref, kind === 'advance' ? 'advance' : 'bill');
  requireLive(record, kind === 'advance' ? 'advance' : 'bill');
  const payment = paymentIn(kind, record, paymentId);
  if (!payment) throw new Error('That payment no longer exists.');
  if (isReversed(payment)) throw new Error('That payment has been reversed.');
  const rr = referenceRef(payment);
  return { ref, record, payment, refDoc: rr ? { ref: rr, snap: await tx.get(rr) } : null };
};

const paymentLogFields = (kind, record, id, payment) => ({
  ...partyOf(partyKind(kind), record, id),
  amount: payment.amount, mode: payment.mode, date: payment.date, payment_id: payment.id, reference: payment.reference || '',
});

// Pending Verification / Verified / Failed. Failed money counts as never received.
export const setPaymentVerification = (kind, id, paymentId, { status, note = '' }) =>
  runTransaction(db, async (tx) => {
    if (!['pending', 'verified', 'failed'].includes(status)) throw new Error('Unknown status.');
    if (status === 'failed' && note.trim().length < 3) throw new Error('Give the reason the payment failed.');
    const { ref, record, payment, refDoc } = await loadPayment(tx, kind, id, paymentId);
    if (!payment.reference) throw new Error('Only UPI payments with a transaction ID are verified.');
    const from = verificationOf(payment);
    if (from === status) throw new Error('That payment already has this status.');
    if (kind === 'advance' && status === 'failed' && ((record.applications || []).length || (record.refunds || []).length)) {
      throw new Error('Part of this advance has been used or refunded, so it cannot be marked failed.');
    }
    const { by, at } = stamp();
    const fields = { verification: status, verification_by: by, verification_at: at, verification_note: note.trim() };
    if (kind !== 'advance' && from === 'failed') {
      const payments = record.payments.map(p => (p.id === paymentId ? { ...p, ...fields } : p));
      if (billPaid({ ...record, payments }) > money(record.total_amount)) {
        throw new Error('The bill has been paid again since this payment failed. Restoring it would overpay the bill.');
      }
    }
    patchPayment(tx, kind, ref, record, paymentId, fields, refDoc);
    logPayment(tx, `payment_${status}`, { ...paymentLogFields(kind, record, id, payment), reason: note.trim() });
  });

// A payment entered by mistake: kept in the list with who and why, counted
// nowhere, and its UPI transaction ID is released so it can be entered again.
export const reverseBillPayment = (collectionName, id, paymentId, { reason }) =>
  runTransaction(db, async (tx) => {
    const { ref, record, payment, refDoc } = await loadPayment(tx, collectionName, id, paymentId);
    if (payment.mode === ADVANCE_MODE) throw new Error('This part was paid from an advance. Cancel the bill instead.');
    const { by, at } = stamp();
    patchPayment(tx, collectionName, ref, record, paymentId, { reversed_at: at, reversed_by: by, reverse_reason: reason.trim() }, null);
    if (refDoc?.snap.exists()) {
      tx.update(refDoc.ref, { released: true, released_by: by, released_at: at, released_reason: reason.trim() });
    }
    logPayment(tx, 'payment_reversed', { ...paymentLogFields(collectionName, record, id, payment), reason: reason.trim() });
  });

// Corrects how a bill payment was made (e.g. keyed as Card, actually UPI). The amount
// and date stay; the old mode is kept on the payment with who changed it and why.
// Moving to UPI needs the bank's transaction ID (reserved like any UPI receipt, and
// Pending Verification); moving away from UPI releases the old ID so it can be used again.
export const changeBillPaymentMode = (collectionName, id, paymentId, { mode, reference = '', reason = '' }) =>
  runTransaction(db, async (tx) => {
    if (collectionName === 'patient_advances') throw new Error('Change the method on bills only.');
    if (!RECEIPT_MODES.includes(mode)) throw new Error('Choose how the payment was made.');
    if (reason.trim().length < 3) throw new Error('Give the reason for the change.');
    const { ref, record, payment, refDoc } = await loadPayment(tx, collectionName, id, paymentId);
    if (payment.mode === ADVANCE_MODE) throw new Error('This part was paid from an advance, so its method cannot be changed.');
    if (isFailed(payment)) throw new Error('This payment is marked failed. Its method cannot be changed.');
    if (payment.mode === mode) throw new Error(`This payment is already recorded as ${mode}.`);
    let claim = null;
    if (needsReference(mode)) {
      const checkedRef = checkReference(reference);
      if (checkedRef.error) throw new Error(checkedRef.error);
      const rr = doc(db, 'payment_references', referenceDocId(checkedRef.reference));
      const snap = await tx.get(rr);
      if (snap.exists() && !snap.data().released) throw new Error(duplicateReferenceMessage(snap.data()));
      claim = { ref: rr, reference: checkedRef.reference };
    }
    const { by, at } = stamp();
    const fields = {
      mode,
      reference: claim ? claim.reference : '',
      verification: claim ? 'pending' : '',
      mode_changed: { from: payment.mode, by, at, reason: reason.trim() },
    };
    const payments = record.payments.map(p => (p.id === paymentId ? { ...p, ...fields } : p));
    const modes = [...new Set(activePayments(payments).filter(p => p.mode !== ADVANCE_MODE).map(p => p.mode))];
    tx.update(ref, { payments, ...(modes.length === 1 ? { payment_mode: modes[0] } : {}) });
    const party = partyOf(partyKind(collectionName), record, id);
    if (refDoc?.snap.exists() && !refDoc.snap.data().released) {
      tx.update(refDoc.ref, { released: true, released_by: by, released_at: at, released_reason: `Method changed to ${mode}: ${reason.trim()}` });
    }
    if (claim) {
      writeReferences(tx, [{ ref: claim.ref, reference: claim.reference, payment: { ...payment, ...fields } }], party);
    }
    logPayment(tx, 'payment_mode_changed', {
      ...party, amount: payment.amount, mode, previous_mode: payment.mode, date: payment.date, payment_id: payment.id,
      reference: fields.reference, reason: reason.trim(),
    });
  });

// Attaches an already-uploaded proof file to a payment.
export const attachPaymentProof = (kind, id, paymentId, proof) =>
  runTransaction(db, async (tx) => {
    const { ref, record, payment, refDoc } = await loadPayment(tx, kind, id, paymentId);
    const { by, at } = stamp();
    patchPayment(tx, kind, ref, record, paymentId, { proof: { ...proof, by, at } }, refDoc);
    logPayment(tx, 'proof_attached', { ...paymentLogFields(kind, record, id, payment), proof_name: proof.name });
  });

// Uploads a file and attaches it. Used right after a payment is saved: the
// payment is already safe by then, so a failed upload is reported, not fatal.
export const attachProofSafely = async (kind, id, paymentId, file, key) => {
  try {
    const proof = await uploadPaymentProof(file, key || paymentId);
    await attachPaymentProof(kind, id, paymentId, proof);
  } catch (e) {
    console.error('Payment proof upload failed:', e);
    if (typeof window !== 'undefined') {
      window.alert(`The payment was saved, but its proof could not be uploaded (${e.message}). Open Payments on that bill and attach it again.`);
    }
  }
};

// ---- Patient advances ------------------------------------------------------

export const addAdvance = async ({ patient, amount, mode, date, note = '', reference = '', proofFile = null, purpose = '' }) => {
  const value = checked(checkAmount(amount, Number.MAX_SAFE_INTEGER, 'advance amount'));
  const { by, byName, at } = stamp();
  const ref = doc(collection(db, 'patient_advances'));
  const advance = {
    patient_id: patient.firebaseId || patient.id,
    patient_name: `${patient.first_name || ''} ${patient.last_name || ''}`.trim(),
    mrd_number: patient.mrd_number || patient.patient_number || '',
    amount: value, mode, date, note,
    ...(purpose ? { purpose } : {}),
    ...(needsReference(mode) ? { reference, verification: 'pending' } : {}),
    applications: [], refunds: [],
    created_by: by, created_by_name: byName, created_at: at,
  };
  await runTransaction(db, async (tx) => {
    const payment = { id: ref.id, mode, amount: value, date, reference: advance.reference };
    const claims = await readReferences(tx, [payment]);
    const party = { patient_id: advance.patient_id, patient_name: advance.patient_name, mrd_number: advance.mrd_number, bill_kind: 'advance', bill_id: ref.id, bill_number: '' };
    tx.set(ref, advance);
    recordReceipts(tx, claims, [payment], party, 'advance_received');
  });
  if (proofFile) await attachProofSafely('advance', ref.id, ref.id, proofFile, advance.reference);
  return ref;
};

// A medicine bill, with any UPI transaction ID reserved in the same step.
export const saveMedicineSale = async (sale) => {
  const ref = doc(collection(db, 'medicine_sales'));
  await runTransaction(db, async (tx) => {
    const claims = await readReferences(tx, sale.payments || []);
    tx.set(ref, sale);
    recordReceipts(tx, claims, sale.payments || [], partyOf('medicine_sale', sale, ref.id), 'payment_received');
  });
  return ref;
};

export const refundAdvance = (id, { amount, mode, date, note = '' }) =>
  runTransaction(db, async (tx) => {
    const ref = doc(db, 'patient_advances', id);
    const advance = await read(tx, ref, 'advance');
    requireLive(advance, 'advance');
    const value = checked(checkAmount(amount, advanceBalance(advance), 'refund'));
    const { by, at } = stamp();
    tx.update(ref, { refunds: [...(advance.refunds || []), { id: newId(), amount: value, mode, date, note, by, at }] });
    logPayment(tx, 'advance_refunded', { ...partyOf('advance', advance, id), amount: value, mode, date });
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
    logPayment(tx, 'advance_cancelled', { ...partyOf('advance', advance, id), amount: advance.amount, reason: reason.trim() });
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
