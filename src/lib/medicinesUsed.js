// The medicines used during an in-patient treatment, gathered from the IP
// Vitals & Daily Log and listed once each. Pure functions only —
// MedicinesUsedButton.jsx loads the entries.
import { escapeHtml as esc } from './escapeHtml';
import { todayLocalDateStr } from './formatDate';

// Entries written before the medicine table existed only have the free text.
const namesOf = (entry) => {
  const rows = (entry.medicine_items || []).map(i => i?.item_name).filter(Boolean);
  return rows.length ? rows : String(entry.medicines_given ?? '').split(/[;\n]/);
};

// Medicine names in the order first given. The same medicine on several days —
// however it was capitalised or spaced — appears once. Future-dated entries
// are left out ("Treatment Days" creates them ahead of time, so nothing has
// been given yet).
export const buildMedicinesUsed = (entries = [], today = todayLocalDateStr()) => {
  const seen = new Map();
  entries
    .map(e => ({ e, date: String(e.date ?? '').slice(0, 10) }))
    .filter(x => x.date && x.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.e.created_at || '').localeCompare(String(b.e.created_at || '')))
    .forEach(({ e }) => {
      namesOf(e).forEach(raw => {
        const name = String(raw).replace(/\s+/g, ' ').trim();
        const key = name.toLowerCase();
        if (name && !seen.has(key)) seen.set(key, name);
      });
    });
  return [...seen.values()];
};

export const buildMedicinesUsedHTML = (patient, medicines) => {
  const name = esc(`${patient?.first_name || ''} ${patient?.last_name || ''}`.trim());
  const rows = medicines.map((m, i) => `<tr><td class="no">${i + 1}</td><td>${esc(m)}</td></tr>`).join('');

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
  td.no { width: 1%; white-space: nowrap; }
  tr { break-inside: avoid; }
</style>
</head>
<body>
<h1>${name}</h1>
<table>
  <thead><tr><th>#</th><th>Medicines Used</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="2">No medicines recorded.</td></tr>'}</tbody>
</table>
</body>
</html>`;
};
