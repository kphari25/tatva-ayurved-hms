// Internal Use: medicines taken from stock for the clinic's own use (ward,
// therapy room, staff) rather than sold. Each one is a document in
// `internal_use_bills`, kept apart from invoices and medicine sales so it never
// counts as income. Items are valued at MRP only: no GST, no discount.
import { collection, doc, runTransaction, increment } from 'firebase/firestore';
import { db } from './firebase';
import { reserveNextInternalUseNumber } from './documentNumbers';
import { getCurrentUser } from './expenses';
import { isCancelled } from './payments';

export const INTERNAL_USE_LABEL = 'Internal Use';

export const itemMrp = (item) => parseFloat(item?.MRP ?? item?.mrp) || 0;

const round2 = (n) => Math.round(n * 100) / 100;
export const lineAmount = (row) => round2((parseFloat(row.quantity) || 0) * (parseFloat(row.mrp) || 0));
export const itemsTotal = (items) => round2((items || []).reduce((sum, r) => sum + lineAmount(r), 0));

// Quantity to take off (or put back on) each inventory item.
const quantitiesByItem = (items) => {
  const byItem = new Map();
  (items || []).forEach(r => {
    const qty = parseFloat(r.quantity) || 0;
    if (r.inventory_id && qty > 0) byItem.set(r.inventory_id, (byItem.get(r.inventory_id) || 0) + qty);
  });
  return byItem;
};

// Existing items only: a medicine since removed from the inventory has no stock to change.
const existingItems = async (tx, byItem) => {
  const found = [];
  for (const [id, qty] of byItem) {
    const ref = doc(db, 'inventory', id);
    if ((await tx.get(ref)).exists()) found.push({ ref, qty });
  }
  return found;
};

// Saves the bill and takes its quantities off stock in one step.
export const saveInternalUse = async (bill) => {
  const billNumber = await reserveNextInternalUseNumber();
  const ref = doc(collection(db, 'internal_use_bills'));
  const user = getCurrentUser();
  const saved = {
    ...bill,
    bill_number: billNumber,
    total_amount: itemsTotal(bill.items),
    created_at: new Date().toISOString(),
    created_by: user.email || '',
  };
  await runTransaction(db, async (tx) => {
    const stock = await existingItems(tx, quantitiesByItem(bill.items));
    tx.set(ref, saved);
    stock.forEach(({ ref: itemRef, qty }) => tx.update(itemRef, { stock_quantity: increment(-qty), last_updated: saved.created_at }));
  });
  return { ...saved, id: ref.id };
};

// Marks a wrong bill cancelled and puts its quantities back on stock.
export const cancelInternalUse = (id, reason) => runTransaction(db, async (tx) => {
  const ref = doc(db, 'internal_use_bills', id);
  const snap = await tx.get(ref);
  if (!snap.exists()) throw new Error('That bill no longer exists.');
  const bill = snap.data();
  if (isCancelled(bill)) throw new Error('That bill has already been cancelled.');
  const stock = await existingItems(tx, quantitiesByItem(bill.items));
  const at = new Date().toISOString();
  tx.update(ref, { status: 'cancelled', cancelled_at: at, cancelled_by: getCurrentUser().email || '', cancel_reason: String(reason || '').trim() });
  stock.forEach(({ ref: itemRef, qty }) => tx.update(itemRef, { stock_quantity: increment(qty), last_updated: at }));
});
