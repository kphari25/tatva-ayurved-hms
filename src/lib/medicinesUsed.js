// Date-wise list of the medicines given to a patient, gathered from the OP
// Visit Log, the IP Vitals & Daily Log and the OP and IP Follow ups. Pure
// functions only — MedicinesUsedButton.jsx loads the entries.
import { escapeHtml as esc } from './escapeHtml';
import { formatDateOnly, todayLocalDateStr } from './formatDate';

// Entries written before the medicine table existed only have the free text.
const namesOf = (entry, text) => {
  const rows = (entry.medicine_items || []).map(i => i?.item_name).filter(Boolean);
  return rows.length ? rows : String(text ?? '').split(/[;\n]/);
};

// [{ date, medicines: [name, …] }], oldest date first. A medicine entered more
// than once on a day — however it was capitalised or spaced — is listed once
// for that day. Days without a medicine are left out, as are future-dated ones
// ("Treatment Days" creates them ahead of time, so nothing has been given yet).
export const buildMedicineDays = ({ opVisits = [], ipDaily = [], followUps = [] }, today = todayLocalDateStr()) => {
  const entries = [
    ...opVisits.map(e => [e, e.medication_notes]),
    ...ipDaily.map(e => [e, e.medicines_given]),
    ...followUps.map(e => [e, e.medicines_given]),
  ]
    .map(([e, text]) => ({
      date: String(e.date ?? '').slice(0, 10),
      order: `${e.time || ''}|${e.created_at || ''}`,
      names: namesOf(e, text),
    }))
    .filter(e => e.date && e.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.order.localeCompare(b.order));

  const days = new Map();
  entries.forEach(({ date, names }) => {
    names.forEach(raw => {
      const name = String(raw).replace(/\s+/g, ' ').trim();
      if (!name) return;
      if (!days.has(date)) days.set(date, new Map());
      const seen = days.get(date);
      const key = name.toLowerCase();
      if (!seen.has(key)) seen.set(key, name);
    });
  });
  return [...days].map(([date, seen]) => ({ date, medicines: [...seen.values()] }));
};

export const buildMedicinesUsedHTML = (patient, days) => {
  const name = esc(`${patient?.first_name || ''} ${patient?.last_name || ''}`.trim());
  const rows = days.map(d => `<tr>
    <td class="date">${esc(formatDateOnly(d.date))}</td>
    <td>${d.medicines.map(m => `<div>${esc(m)}</div>`).join('')}</td>
  </tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>Medicines – ${name}</title>
<style>
  body { font-family: Arial, sans-serif; font-size: 14px; color: #111; margin: 24px; }
  h1 { font-size: 18px; margin: 0 0 14px; color: #1a5f4e; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #bbb; padding: 8px 10px; text-align: left; vertical-align: top; }
  th { background: #f0f0f0; }
  td.date { white-space: nowrap; width: 1%; font-weight: bold; }
  td div + div { margin-top: 4px; }
  tr { break-inside: avoid; }
</style>
</head>
<body>
<h1>${name}</h1>
<table>
  <thead><tr><th>Date</th><th>Medicines Used</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="2">No medicines recorded.</td></tr>'}</tbody>
</table>
</body>
</html>`;
};
