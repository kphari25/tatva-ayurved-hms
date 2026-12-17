// Free bottles that come with a bulk purchase ("buy 10, get 2 free").
// They add to stock but not to what the clinic paid, so the cost is spread over
// every bottle: 10 paid at Rs.100 + 2 free = 12 bottles at Rs.83.3333. Stock value
// (quantity x purchase price) then stays at Rs.1000 and no total in the app moves.
// Pure — no database access.
const round4 = (n) => Math.round(n * 10000) / 10000;

// row: { stock_quantity (bottles paid for), free_quantity, purchase_price }
export const stockWithFree = (row) => {
  const paid = parseInt(row.stock_quantity) || 0;
  const free = Math.max(0, parseInt(row.free_quantity) || 0);
  const price = parseFloat(row.purchase_price) || 0;
  const qty = paid + free;
  return { paid, free, qty, unitCost: free > 0 && qty > 0 ? round4(price * paid / qty) : price };
};

// An empty free-bottles cell is fine; anything else must be a whole number, 0 or more.
export const validFree = (v) => v === '' || v == null || /^\d+$/.test(String(v).trim());
