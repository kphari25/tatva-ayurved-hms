import { collection, doc, getDocs, query, runTransaction, where } from 'firebase/firestore';
import { db } from './firebase';
import { planRemoval } from './purchaseBillPlan';
import { live } from './payments';

// Sales lower only an item's total stock, not a particular batch, so any sale or
// ml usage of a medicine since the invoice was saved counts as "already used".
const usedSince = async (bill, changes) => {
  const since = (name) => getDocs(query(collection(db, name), where('created_at', '>=', bill.created_at)));
  const [sales, usage] = await Promise.all([since('medicine_sales'), since('inventory_usage')]);
  // A cancelled bill has already put its stock back.
  const sold = new Set(live(sales.docs.map(d => d.data())).flatMap(s => (s.items || []).map(i => i.inventory_id)));
  const consumed = new Set(usage.docs.map(d => d.data().inventory_id));
  return changes.filter(c => sold.has(c.id) || consumed.has(c.id))
    .map(c => `${c.name}: sold or used since this invoice was saved.`);
};

// What deleting would do, for the confirmation. Changes nothing.
export const checkBillDeletion = async (bill) => {
  const snap = await getDocs(collection(db, 'inventory'));
  // Spread first, _id last, so a legacy field can't clobber the document id.
  const plan = planRemoval(bill, snap.docs.map(d => ({ ...d.data(), _id: d.id })));
  plan.blockers.push(...await usedSince(bill, plan.changes));
  return plan;
};

// Takes the stock back and deletes the invoice in one transaction, re-planned
// from fresh data in case stock moved while the confirmation was open.
export const deleteBill = async (bill, checked) => {
  await runTransaction(db, async (tx) => {
    const billRef = doc(db, 'purchase_bills', bill.id);
    if (!(await tx.get(billRef)).exists()) throw new Error('This invoice has already been deleted.');
    const snaps = await Promise.all(checked.changes.map(c => tx.get(doc(db, 'inventory', c.id))));
    const plan = planRemoval(bill, snaps.filter(s => s.exists()).map(s => ({ ...s.data(), _id: s.id })));
    if (plan.blockers.length || plan.changes.length !== checked.changes.length) {
      throw new Error('Stock changed while you were confirming. Try again.');
    }
    plan.changes.forEach(c => {
      const ref = doc(db, 'inventory', c.id);
      if (c.remove) tx.delete(ref);
      else tx.update(ref, { ...c.patch, last_updated: new Date().toISOString() });
    });
    tx.delete(billRef);
  });
};
