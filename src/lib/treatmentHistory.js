// Date-wise list of the treatments performed for a patient, gathered from the
// OP Visit Log, the IP Vitals & Daily Log and the OP and IP Follow ups. Pure
// functions only — TreatmentHistoryButton.jsx loads the entries.
import { escapeHtml as esc } from './escapeHtml';
import { formatDateOnly, todayLocalDateStr } from './formatDate';

// The treatment pickers add "(₹1,500)" after the name; prices aren't wanted on
// clinical printouts.
export const withoutPrices = (text) => String(text ?? '').replace(/\s*\(₹[\d,.]+\)/g, '').trim();

// [{ date, treatments: [text, …] }], latest date first. Entries without a
// treatment are left out, as are future-dated ones ("Treatment Days" creates
// them ahead of time, so nothing has been performed yet).
export const buildTreatmentDays = ({ opVisits = [], ipDaily = [], followUps = [] }, today = todayLocalDateStr()) => {
  const entries = [
    ...opVisits.map(e => [e, e.treatment_notes || e.medicines_procedures]),
    ...ipDaily.map(e => [e, e.treatment_performed]),
    ...followUps.map(e => [e, e.treatment_performed]),
  ]
    .map(([e, text]) => ({
      date: String(e.date ?? '').slice(0, 10),
      order: `${e.time || ''}|${e.created_at || ''}`,
      treatment: withoutPrices(text),
    }))
    .filter(e => e.date && e.date <= today && e.treatment)
    .sort((a, b) => b.date.localeCompare(a.date) || b.order.localeCompare(a.order));

  const days = [];
  entries.forEach(({ date, treatment }) => {
    if (days[days.length - 1]?.date !== date) days.push({ date, treatments: [] });
    days[days.length - 1].treatments.push(treatment);
  });
  return days;
};

export const buildTreatmentHistoryHTML = (patient, days) => {
  const name = esc(`${patient?.first_name || ''} ${patient?.last_name || ''}`.trim());
  const rows = days.map(d => `<tr>
    <td class="date">${esc(formatDateOnly(d.date))}</td>
    <td>${d.treatments.map(t => `<div>${esc(t).replace(/\r?\n/g, '<br>')}</div>`).join('')}</td>
  </tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<title>Treatments – ${name}</title>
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
  <thead><tr><th>Date</th><th>Treatments Performed</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="2">No treatments recorded.</td></tr>'}</tbody>
</table>
</body>
</html>`;
};
