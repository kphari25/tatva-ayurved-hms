// Fixed assets with depreciation, loans, deposits and capital, and the Balance
// Sheet worked out from them and from the records staff already enter. Pure
// functions only. Nothing here is tax advice: the figures are prepared for the
// chartered accountant to check.
import { money, live, isCancelled, billDue, expenseDue, advanceBalance } from './payments.js';
import { dayKey } from './accounts.js';
import { financialYearOf, financialYearRange } from './financialYear.js';
import { valueOfStock } from './stockValue.js';

const num = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};

const dayNumber = (day) => Math.round(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) / 86400000);
const daysBetween = (from, to) => dayNumber(to) - dayNumber(from) + 1; // both days counted

// ---- Fixed assets ----------------------------------------------------------
// Written-down-value method at a rate per year. An asset put to use for less
// than 180 days in the year it was bought gets half the rate that year (the
// Income Tax rule), which the accountant can override by editing the rate.

export const ASSET_CATEGORIES = [
  { id: 'furniture', label: 'Furniture & fittings', rate: 10 },
  { id: 'medical', label: 'Medical equipment', rate: 15 },
  { id: 'computer', label: 'Computers & software', rate: 40 },
  { id: 'building', label: 'Building', rate: 10 },
  { id: 'vehicle', label: 'Vehicles', rate: 15 },
  { id: 'electrical', label: 'Electrical & other equipment', rate: 15 },
];

// One financial year's schedule for one asset: { opening, additions, depreciation, closing }.
export const assetYear = (asset, fy) => {
  const cost = money(asset.cost);
  const bought = dayKey(asset.purchase_date);
  const none = { opening: 0, additions: 0, depreciation: 0, closing: 0 };
  if (!bought || !(cost > 0) || isCancelled(asset)) return none;
  const boughtFy = financialYearOf(bought);
  if (fy < boughtFy) return none;
  const rate = num(asset.rate) / 100;
  const sold = asset.sold_date ? financialYearOf(dayKey(asset.sold_date)) : null;

  let wdv = 0;
  for (let y = boughtFy; y <= fy; y++) {
    if (sold !== null && y > sold) return { ...none, opening: 0 };
    const opening = y === boughtFy ? 0 : wdv;
    const additions = y === boughtFy ? cost : 0;
    const base = opening + additions;
    const { to } = financialYearRange(y);
    const days = y === boughtFy ? daysBetween(bought, to) : 365;
    const depreciation = money(base * rate * (days < 180 ? 0.5 : 1));
    const closing = money(base - depreciation);
    if (y === fy) {
      // Sold in this year: the book value leaves with it.
      return sold === y ? { opening, additions, depreciation, closing: 0, disposed: closing } : { opening, additions, depreciation, closing };
    }
    wdv = sold === y ? 0 : closing;
  }
  return none;
};

// Value of an asset on `day`: whole years' depreciation up to the last year end,
// plus this year's depreciation for the days elapsed so far.
export const assetValueOn = (asset, day) => {
  const fy = financialYearOf(day);
  const bought = dayKey(asset.purchase_date);
  if (!bought || bought > day || isCancelled(asset)) return { cost: 0, accumulated: 0, net: 0 };
  if (asset.sold_date && dayKey(asset.sold_date) <= day) return { cost: 0, accumulated: 0, net: 0 };
  const cost = money(asset.cost);
  const thisYear = assetYear(asset, fy);
  const { from, to } = financialYearRange(fy);
  const start = bought > from ? bought : from;
  const elapsed = daysBetween(start, day) / daysBetween(start, to);
  const depreciationSoFar = money(thisYear.depreciation * Math.min(1, elapsed));
  const net = money(thisYear.opening + thisYear.additions - depreciationSoFar);
  return { cost, accumulated: money(cost - net), net };
};

// The depreciation charge for a financial year, across all assets.
export const depreciationSchedule = (assets, fy) => {
  const rows = assets.filter(a => !isCancelled(a)).map(a => ({ asset: a, ...assetYear(a, fy) }))
    .filter(r => r.opening > 0 || r.additions > 0);
  const total = (key) => money(rows.reduce((s, r) => s + r[key], 0));
  return { rows, opening: total('opening'), additions: total('additions'), depreciation: total('depreciation'), closing: total('closing') };
};

// ---- Loans, deposits and capital -------------------------------------------
// kind: loan (taken) | deposit_held (received from others) | deposit_given (paid
// to others) | capital (owner's money). direction: 'in' = money came into the
// business, 'out' = money went out.

export const ENTRY_KINDS = [
  { id: 'loan', label: 'Loan taken', inLabel: 'Loan received', outLabel: 'Repayment' },
  { id: 'deposit_held', label: 'Deposit held (patients, tenants, others)', inLabel: 'Deposit received', outLabel: 'Deposit returned' },
  { id: 'deposit_given', label: 'Deposit given (rent, utilities)', inLabel: 'Deposit returned to us', outLabel: 'Deposit paid' },
  { id: 'capital', label: "Owner's capital", inLabel: 'Capital introduced', outLabel: 'Drawings / withdrawn' },
];

export const entryBalances = (entries, upTo = '') => {
  const b = { loan: 0, deposit_held: 0, deposit_given: 0, capital: 0, drawings: 0, introduced: 0 };
  live(entries).forEach(e => {
    if (upTo && dayKey(e.date) > upTo) return;
    const amount = money(e.amount);
    const signed = e.direction === 'out' ? -amount : amount;
    if (e.kind === 'deposit_given') b.deposit_given -= signed; // money out makes the asset
    else if (b[e.kind] !== undefined) b[e.kind] += signed;
    if (e.kind === 'capital') {
      if (e.direction === 'out') b.drawings += amount; else b.introduced += amount;
    }
  });
  Object.keys(b).forEach(k => { b[k] = money(b[k]); });
  return b;
};

// ---- Balance Sheet ---------------------------------------------------------
// As at `day`, from the cash book's closing balances, current stock at purchase
// price, what patients owe and what is owed, fixed assets after depreciation, and
// the loan/deposit/capital entries. Owner's funds are what is left after the
// liabilities, split into what can be explained and the remainder.
//
// stockValue / cashClosing are passed in because they come from other screens'
// own calculations (the inventory list and the cash book).
export const buildBalanceSheet = ({
  day, cash = 0, bank = 0, stockValue = 0, invoices = [], medicineSales = [], expenses = [], advances = [],
  assets = [], entries = [], profitSinceStart = 0, openingStock = 0, start = '',
}) => {
  const patientDues = money(
    live(invoices).filter(i => dayKey(i.invoice_date || i.created_at) <= day).reduce((s, i) => s + billDue(i), 0)
    + live(medicineSales).filter(m => dayKey(m.sale_date || m.created_at) <= day).reduce((s, m) => s + billDue(m), 0),
  );
  const supplierDues = money(live(expenses).filter(e => dayKey(e.date || e.created_at) <= day).reduce((s, e) => s + expenseDue(e), 0));
  const advancesHeld = money(live(advances).filter(a => dayKey(a.date) <= day).reduce((s, a) => s + advanceBalance(a), 0));

  const fixed = assets.filter(a => !isCancelled(a)).map(a => ({ asset: a, ...assetValueOn(a, day) })).filter(r => r.cost > 0);
  const fixedNet = money(fixed.reduce((s, r) => s + r.net, 0));
  const eb = entryBalances(entries, day);

  const assetLines = [
    { id: 'cash', label: 'Cash in hand', amount: money(cash) },
    { id: 'bank', label: 'Bank balance', amount: money(bank) },
    { id: 'stock', label: 'Stock of medicines (at purchase price)', amount: money(stockValue) },
    { id: 'patient_dues', label: 'Due from patients', amount: patientDues },
    { id: 'deposit_given', label: 'Deposits given', amount: eb.deposit_given },
    { id: 'fixed', label: 'Fixed assets (after depreciation)', amount: fixedNet },
  ];
  const liabilityLines = [
    { id: 'supplier_dues', label: 'Due to suppliers and others', amount: supplierDues },
    { id: 'advances', label: 'Patient advances held', amount: advancesHeld },
    { id: 'loans', label: 'Loans', amount: eb.loan },
    { id: 'deposit_held', label: 'Deposits held', amount: eb.deposit_held },
  ];
  const totalAssets = money(assetLines.reduce((s, l) => s + l.amount, 0));
  const totalLiabilities = money(liabilityLines.reduce((s, l) => s + l.amount, 0));
  const ownersFunds = money(totalAssets - totalLiabilities);

  // What can be explained: capital put in less taken out, and the profit made
  // since the books started (stock-adjusted, after depreciation). The rest is the
  // opening position and anything the records do not capture.
  const stockChange = money(stockValue - num(openingStock));
  // Value at the start, plus assets bought since, less value now. (Asset
  // disposals are not handled: cancel a wrongly entered asset instead.)
  const depreciationSinceStart = start
    ? money(assets.filter(a => !isCancelled(a)).reduce((s, a) => {
      const boughtLater = dayKey(a.purchase_date) > start && dayKey(a.purchase_date) <= day ? money(a.cost) : 0;
      return s + assetValueOn(a, start).net + boughtLater - assetValueOn(a, day).net;
    }, 0))
    : 0;
  // An asset whose price was also entered as an expense has already reduced the
  // profit, so that amount is put back here.
  const capitalisedExpense = start
    ? money(assets.filter(a => !isCancelled(a) && a.in_expenses && dayKey(a.purchase_date) > start && dayKey(a.purchase_date) <= day)
      .reduce((s, a) => s + money(a.cost), 0))
    : 0;
  const explained = [
    { id: 'capital', label: "Owner's capital introduced less drawings", amount: eb.capital },
    { id: 'profit', label: 'Profit since the books started (as per Profit & Loss)', amount: money(profitSinceStart) },
    { id: 'capitalised', label: 'Asset purchases already counted as expenses, added back', amount: capitalisedExpense },
    { id: 'stock', label: 'Change in stock value since the start', amount: stockChange },
    { id: 'depreciation', label: 'Depreciation since the start', amount: -depreciationSinceStart },
  ];
  const remainder = money(ownersFunds - explained.reduce((s, l) => s + l.amount, 0));

  return {
    day, assetLines, liabilityLines, totalAssets, totalLiabilities, ownersFunds,
    explained, remainder, fixed, patientDues, supplierDues,
    balanced: money(totalLiabilities + ownersFunds) === totalAssets,
  };
};

// Current stock valued at purchase price.
export const stockValueOf = (inventory) => money(inventory.reduce(
  (s, i) => s + valueOfStock(i, i.purchase_price ?? i.purchase_rate), 0));
