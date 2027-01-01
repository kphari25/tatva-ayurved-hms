// A medicine bill line is sold either in bottles (or units) or, for liquids
// with a bottle size, in ml: { unit: 'ml', quantity: 150, pack_size: 1000,
// rate: price per ml }.
const num = (v) => Number(v) || 0;

export const isMlLine = (line) => line?.unit === 'ml' && num(line.pack_size) > 0;

// The line's quantity in bottles, for stock counts and sales figures:
// 150 ml of a 1000 ml bottle is 0.15.
export const saleUnits = (line) => (isMlLine(line) ? num(line.quantity) / num(line.pack_size) : num(line?.quantity));

// "150 ml" or "2", as shown on bills and lists.
export const saleQtyLabel = (line) => (isMlLine(line) ? `${line.quantity} ${line.pack_unit || 'ml'}` : `${line?.quantity ?? ''}`);

// Price of one ml, kept to 4 decimals so that qty × rate stays accurate.
export const perMlRate = (bottleRate, packSize) => (num(packSize) > 0 ? Math.round((num(bottleRate) / num(packSize)) * 10000) / 10000 : 0);
