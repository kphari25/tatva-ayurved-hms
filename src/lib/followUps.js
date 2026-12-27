// The data side of a case sheet's log entries: blank / normalised follow-ups
// and the printed tables. Shared by the IP and OP case sheets.
import { buildMedicineItemsTableHTML } from './medicineSummary';
import { escapeFields, escapeHtmlMultiline } from './escapeHtml';
import { formatDateOnly } from './formatDate';
import { withoutPrices } from './treatmentHistory';

const fmtDate = (d) => formatDateOnly(d);

export const today = () => new Date().toISOString().split('T')[0];

// A follow-up visit records the same things as a Vitals & Daily Log entry.
export const emptyFollowUp = () => ({
  date: today(),
  bp_morning: '',
  bp_evening: '',
  temperature: '',
  pulse: '',
  spo2: '',
  weight: '',
  diet: '',
  treatment_performed: '',
  treatment_items: [],
  medicines_given: '',
  medicine_items: [],
  doctors_notes: '',
});
// The first version of IP follow-ups stored a single "notes" field; show it as
// the Doctor's Notes so those entries carry over.
export const normFollowUp = ({ notes, ...f }) => ({ ...emptyFollowUp(), ...f, doctors_notes: f.doctors_notes ?? notes ?? '' });
// Whether a Daily Log / Follow up entry form has anything typed in it (the
// date and Treatment Days alone don't count) — a blank form isn't kept as a draft.
export const entryHasContent = (f) => {
  if (!f) return false;
  const text = ['bp_morning', 'bp_evening', 'temperature', 'pulse', 'spo2', 'weight', 'diet', 'treatment_performed', 'doctors_notes'];
  return text.some(k => String(f[k] || '').trim() !== '')
    || (f.treatment_items || []).length > 0
    || (f.medicine_items || []).some(m => m && (m.item_name || m.dose || m.frequency || m.instructions || m.days || m.ml_used));
};
export const sortFollowUps = (list) => (list || []).map(normFollowUp).sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));

// ── Printed tables ──────────────────────────────────────────────────────
// Row builders take entries whose text is already HTML-escaped (medicine_items
// is escaped by buildMedicineItemsTableHTML itself).
export const buildVitalsRows = (entries) => entries.filter(e => e.bp_morning || e.bp_evening || e.temperature || e.pulse || e.spo2 || e.weight)
  .map(e => `<tr><td>${fmtDate(e.date)}</td><td>${e.bp_morning || ''}</td><td>${e.bp_evening || ''}</td><td>${e.temperature || ''}</td><td>${e.pulse || ''}</td><td>${e.spo2 || ''}</td><td>${e.weight || ''}</td></tr>`).join('');
export const buildTreatmentRows = (entries) => entries.filter(e => e.treatment_performed || e.medicines_given)
  .map(e => `<tr><td>${fmtDate(e.date)}</td><td>${withoutPrices(e.treatment_performed)}</td><td>${buildMedicineItemsTableHTML(e.medicine_items) || e.medicines_given || ''}</td></tr>`).join('');
const buildReportRows = (entries) => entries.filter(e => e.doctors_notes || e.diet)
  .map(e => `<tr><td>${fmtDate(e.date)}</td><td>${e.doctors_notes || ''}${e.diet ? `${e.doctors_notes ? '<br>' : ''}<strong>Diet:</strong> ${e.diet}` : ''}</td><td>${e.created_by || ''}</td></tr>`).join('');

export const buildFollowUpPrintHTML = (rawFollowUps) => {
  // Notes keep their line breaks; nested medicine_items stay raw.
  const followUps = sortFollowUps(rawFollowUps).map(f => ({
    ...escapeFields(f),
    doctors_notes: escapeHtmlMultiline(f.doctors_notes),
    diet: escapeHtmlMultiline(f.diet),
  }));
  const noRows = (cols) => `<tr><td colspan="${cols}" style="text-align:center;color:#888;">No records</td></tr>`;
  return `
<div class="section-title">Follow up — Blood Pressure &amp; Temperature</div>
<table class="grid">
  <thead><tr><th>Date</th><th>BP (Morning)</th><th>BP (Evening)</th><th>Temperature</th><th>Pulse</th><th>SpO2</th><th>Weight</th></tr></thead>
  <tbody>${buildVitalsRows(followUps) || noRows(7)}</tbody>
</table>

<div class="section-title">Follow up — Treatment &amp; Medicine Given</div>
<table class="grid">
  <thead><tr><th style="width:90px;">Date</th><th>Treatment / Procedure</th><th>Medicines</th></tr></thead>
  <tbody>${buildTreatmentRows(followUps) || noRows(3)}</tbody>
</table>

<div class="section-title">Follow up — Doctor's Notes</div>
<table class="grid">
  <thead><tr><th style="width:90px;">Date</th><th>Notes / Diet</th><th>Recorded By</th></tr></thead>
  <tbody>${buildReportRows(followUps) || noRows(3)}</tbody>
</table>`;
};
