// Dated history on the OP and IP case sheets. A history field keeps the text
// first written in it, and later visits add their own dated notes beneath:
//   sheet[field]                   the original text
//   sheet.history_dates[field]     the day it was written (YYYY-MM-DD)
//   sheet.history_updates[field]   [{ id, date, text, by }]
import { formatDateOnly } from './formatDate.js';

export const IP_HISTORY_FIELDS = [
  'history_presenting_complaints', 'history_past_illness', 'family_history', 'current_medicines', 'medication_details',
];
export const OP_HISTORY_FIELDS = [
  'history_present_illness', 'history_previous_illness', 'family_history', 'medication_details',
];

const has = (v) => String(v ?? '').trim() !== '';

// Text saved before dates were kept is dated from the sheet itself, once, so a
// later change of admission or case date doesn't re-date it.
export const withHistoryDates = (sheet, fields, sheetDate) => {
  const dates = { ...sheet.history_dates };
  fields.forEach(f => { if (has(sheet[f]) && !dates[f] && sheetDate) dates[f] = sheetDate; });
  return { ...sheet, history_dates: dates };
};

// Written updates of one field, oldest first.
export const updatesOf = (sheet, field) =>
  [...(sheet?.history_updates?.[field] || [])]
    .filter(u => has(u.text))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));

// The sheet with each field's updates written into its text, dated, for
// printing and for copying into other records. Fields without updates are
// left exactly as they are.
export const withHistoryText = (sheet, fields) => {
  if (!sheet) return sheet;
  const out = { ...sheet };
  fields.forEach(f => {
    const updates = updatesOf(sheet, f);
    if (!updates.length) return;
    const first = sheet.history_dates?.[f];
    out[f] = [
      has(sheet[f]) && `${first ? `${formatDateOnly(first)}: ` : ''}${String(sheet[f]).trim()}`,
      ...updates.map(u => `${formatDateOnly(u.date)}${u.by ? ` (${u.by})` : ''}: ${u.text.trim()}`),
    ].filter(Boolean).join('\n');
  });
  return out;
};
