// What the stock on hand is worth. For a liquid item (one with a pack size) the
// opened bottle counts for the part still in it: 9 sealed + 400 ml of a 450 ml
// bottle is 9.89 bottles' worth.
const num = (v) => Number(v) || 0;

export const isPackItem = (item) => num(item?.pack_size) > 0;

// Bottles (or units) on hand, including the fraction left in an opened bottle.
export const stockUnits = (item) => num(item?.stock_quantity)
  + (isPackItem(item) ? num(item.open_balance) / num(item.pack_size) : 0);

// `price` is per sealed bottle or unit.
export const valueOfStock = (item, price) => Math.max(0, stockUnits(item)) * num(price);
