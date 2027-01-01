// What was bought, rebuilt from what is left. Stock records count down as
// medicines leave: opening a bottle lowers its batch, and an item without
// batches only has its current stock, which every sale lowers. The purchase
// cost must not move with that, so what has left is added back.
import { live } from './payments.js';
import { isMlLine } from './saleQty.js';

const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

// inventory id → { bottles, ml }: everything sold, used internally or logged as used.
export const stockOut = ({ medicineSales = [], internalUse = [], usage = [] }) => {
  const out = new Map();
  const add = (id, field, qty) => {
    if (!id || !(qty > 0)) return;
    if (!out.has(id)) out.set(id, { bottles: 0, ml: 0 });
    out.get(id)[field] += qty;
  };
  [...live(medicineSales), ...live(internalUse)].forEach(bill => (bill.items || []).forEach(line =>
    add(line.inventory_id, isMlLine(line) ? 'ml' : 'bottles', num(line.quantity))));
  usage.forEach(u => add(u.inventory_id, 'ml', num(u.ml)));
  return out;
};

// Bottles opened so far: the ml that has gone plus what is left in the open one.
const openedBottles = (item, ml) => (num(item.pack_size) > 0
  ? Math.max(0, Math.round((num(item.open_balance) + ml) / num(item.pack_size)))
  : 0);

const expiry = (b) => String(b.expiry_date || '9999-12-31');

// [{ batch, date, qty, price }] as bought.
export const boughtStock = (item, out = { bottles: 0, ml: 0 }) => {
  const itemDate = item.purchase_date || item.created_at || item.last_purchase_date || '';
  const itemPrice = num(item.purchase_price ?? item.purchase_rate);
  const batches = Array.isArray(item.batches) ? item.batches : [];
  const opened = openedBottles(item, out.ml);

  if (batches.length === 0) {
    return [{ batch: item.batch_number || '', date: itemDate, qty: num(item.stock_quantity) + out.bottles + opened, price: itemPrice }];
  }

  const rows = batches.map(b => ({
    batch: b.batch_number || '',
    date: b.purchase_date || itemDate,
    qty: num(b.quantity) + num(b.opened),
    price: num(b.purchase_price ?? itemPrice),
  }));
  // Bottles opened before batches noted it came off the earliest expiry first.
  const unnoted = opened - batches.reduce((s, b) => s + num(b.opened), 0);
  if (unnoted > 0) {
    const first = batches.reduce((best, b, i) => (expiry(b) < expiry(batches[best]) ? i : best), 0);
    rows[first].qty += unnoted;
  }
  return rows;
};
