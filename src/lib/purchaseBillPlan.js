// Works out what deleting a Manual Entry invoice has to take back out of
// inventory. Pure — no database access.

const norm = (v) => String(v ?? '').trim().toLowerCase();
const sameItem = (item, line) => norm(item.item_name) === norm(line.item_name) || norm(item.item_code) === norm(line.item_code);
const round2 = (n) => Math.round(n * 100) / 100;

const sameHeader = (batch, bill) => !!batch.purchase_header
  && ['invoice_no', 'ref_no', 'party', 'invoice_date'].every(k => batch.purchase_header[k] === bill.header[k]);

// Whether a Manual Entry invoice is the one that added this batch.
export const isBillOfBatch = (bill, batch) =>
  (batch.purchase_bill_id ? batch.purchase_bill_id === bill.id : sameHeader(batch, bill));

// Batches saved with a purchase_bill_id match exactly. Invoices saved before
// that existed are matched on the bill details and batch values instead.
const isBatchOfLine = (batch, item, bill, line, lineIndex) => {
  if (batch.purchase_bill_id) return batch.purchase_bill_id === bill.id && batch.purchase_bill_line === lineIndex;
  return sameHeader(batch, bill)
    && norm(item.item_name) === norm(line.item_name)
    && norm(batch.batch_number) === norm(line.batch_number)
    && Number(batch.purchase_price) === parseFloat(line.purchase_price)
    && Number(batch.mrp) === parseFloat(line.MRP);
};

/**
 * @param bill      purchase_bills document, with its id
 * @param inventory inventory documents, each with _id
 * @returns changes  [{ id, name, remove }] or [{ id, name, patch }]
 *          blockers reasons the invoice cannot be deleted
 *          missing  medicines already gone from inventory (nothing to take back)
 */
export const planRemoval = (bill, inventory) => {
  const claimed = new Map(); // item id → Set of batch indexes belonging to this invoice
  const blockers = [];
  const missing = [];

  bill.items.forEach((line, lineIndex) => {
    // The batch holds the bottles paid for plus any that came free.
    const qty = (parseInt(line.stock_quantity) || 0) + Math.max(0, parseInt(line.free_quantity) || 0);
    let found = null;
    for (const item of inventory) {
      const used = claimed.get(item._id);
      const index = (item.batches || []).findIndex((b, i) => !used?.has(i) && isBatchOfLine(b, item, bill, line, lineIndex));
      if (index >= 0) { found = { item, index }; break; }
    }
    if (!found) {
      if (inventory.some(item => sameItem(item, line))) blockers.push(`${line.item_name}: the stock from this invoice can no longer be identified in inventory.`);
      else missing.push(line.item_name);
      return;
    }
    const left = Number(found.item.batches[found.index].quantity);
    if (left !== qty) {
      blockers.push(`${line.item_name}: batch quantity is now ${left}, but this invoice added ${qty}.`);
      return;
    }
    if (!claimed.has(found.item._id)) claimed.set(found.item._id, new Set());
    claimed.get(found.item._id).add(found.index);
  });

  const changes = [];
  claimed.forEach((indexes, id) => {
    const item = inventory.find(i => i._id === id);
    const removed = item.batches.filter((_, i) => indexes.has(i));
    const batches = item.batches.filter((_, i) => !indexes.has(i));
    const qty = removed.reduce((sum, b) => sum + Number(b.quantity), 0);
    const stock = (Number(item.stock_quantity) || 0) - qty;
    if (stock < 0) {
      blockers.push(`${item.item_name}: only ${Number(item.stock_quantity) || 0} in stock, but this invoice added ${qty}.`);
      return;
    }
    // A medicine this invoice created (same timestamp) goes with it.
    if (item.created_at === bill.created_at && batches.length === 0 && stock === 0) {
      changes.push({ id, name: item.item_name, remove: true });
      return;
    }
    const patch = { batches, stock_quantity: stock };
    // Put price, MRP and last purchase date back to what the remaining batches say.
    const batchQty = batches.reduce((sum, b) => sum + (Number(b.quantity) || 0), 0);
    if (batchQty > 0) {
      patch.purchase_price = round2(batches.reduce((sum, b) => sum + (Number(b.quantity) || 0) * (Number(b.purchase_price) || 0), 0) / batchQty);
    }
    const last = batches[batches.length - 1];
    if (last && Number(last.mrp) > 0) patch.MRP = Number(last.mrp);
    if (last?.purchase_date) patch.last_purchase_date = last.purchase_date;
    changes.push({ id, name: item.item_name, patch });
  });

  return { changes, blockers, missing };
};
