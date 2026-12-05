// Indian financial year (1 April to 31 March) and calendar-month helpers, all on
// plain YYYY-MM-DD strings. A year is named by the calendar year it starts in:
// 2026 means April 2026 to March 2027.

const pad = (n) => String(n).padStart(2, '0');

export const financialYearOf = (day) => {
  const year = Number(day.slice(0, 4));
  return Number(day.slice(5, 7)) >= 4 ? year : year - 1;
};

export const financialYearLabel = (fy) => `${fy}-${String(fy + 1).slice(2)}`;

export const financialYearRange = (fy) => ({ from: `${fy}-04-01`, to: `${fy + 1}-03-31` });

// 'YYYY-MM' keys, April first.
export const financialYearMonths = (fy) => Array.from({ length: 12 }, (_, i) => {
  const month = ((i + 3) % 12) + 1;
  return `${month >= 4 ? fy : fy + 1}-${pad(month)}`;
});

export const daysInMonth = (monthKey) => new Date(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7)), 0).getDate();

export const monthRange = (monthKey) => ({ from: `${monthKey}-01`, to: `${monthKey}-${pad(daysInMonth(monthKey))}` });

export const monthLabel = (monthKey, month = 'long') =>
  new Date(Number(monthKey.slice(0, 4)), Number(monthKey.slice(5, 7)) - 1, 1)
    .toLocaleDateString('en-IN', { month, year: 'numeric' });

export const previousMonth = (monthKey) => {
  const year = Number(monthKey.slice(0, 4));
  const month = Number(monthKey.slice(5, 7));
  return month === 1 ? `${year - 1}-12` : `${year}-${pad(month - 1)}`;
};

// The same day a year earlier (29 February becomes 28).
export const yearBefore = (day) => {
  const date = `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`;
  return date.endsWith('-02-29') ? `${date.slice(0, 8)}28` : date;
};
