// The OP Visit Log as printed: one full-width block per visit, so long text has
// room to run across the page. Details that weren't entered are left out. A5 has
// its own layout (headings above the text, medicines as a list), not a shrunk A4.
// The only signature is the physician's, at the foot of the case sheet.
// Entries must already be HTML-escaped (medicine items are escaped here by
// buildMedicineItemsTableHTML).
import { buildMedicineItemsTableHTML } from './medicineSummary';
import { withoutPrices } from './treatmentHistory';
import { escapeHtml } from './escapeHtml';

const part = (label, value) => (value
  ? `<div class="visit-part"><div class="visit-label">${label}</div><div class="visit-value">${value}</div></div>`
  : '');

// A5 is too narrow for a medicine table: name, dose and days on one line, the
// instructions under it.
const medicineList = (items) => {
  const rows = (items || []).filter(i => i.item_name);
  if (!rows.length) return '';
  return `<ol class="med-list">${rows.map(i => {
    const facts = [i.dose, i.frequency, i.days && `Days: ${i.days}`].filter(Boolean).map(escapeHtml).join(' · ');
    return `<li><strong>${escapeHtml(i.item_name)}</strong>${facts ? ` — ${facts}` : ''}${i.instructions ? `<div class="med-note">${escapeHtml(i.instructions)}</div>` : ''}</li>`;
  }).join('')}</ol>`;
};

const visitBlock = (v, { fmtDate, fmtTime, paper }) => {
  const medicines = paper === 'A5'
    ? medicineList(v.medicine_items)
    : buildMedicineItemsTableHTML(v.medicine_items, { hideEmptyColumns: true });
  const facts = [
    v.pain_intensity_score && `Pain score: <strong>${v.pain_intensity_score}</strong>`,
    v.next_followup_date && `Next follow-up: <strong>${fmtDate(v.next_followup_date)}</strong>`,
    v.signed_by && `Seen by: <strong>${v.signed_by}</strong>`,
  ].filter(Boolean).join('<span class="visit-gap"></span>');
  return `<div class="visit">
    <div class="visit-head">
      <span class="visit-date">${fmtDate(v.date)}${v.time ? `, ${fmtTime(v.time)}` : ''}</span>
      <span>${facts}</span>
    </div>
    ${part('Clinical findings', v.clinical_findings)}
    ${part('Medication', medicines || v.medication_notes)}
    ${part('Treatment', withoutPrices(v.treatment_notes || v.medicines_procedures))}
  </div>`;
};

export const buildVisitLogHTML = (visits, formatters) => (visits.length
  ? visits.map(v => visitBlock(v, formatters)).join('')
  : '<p class="visit-none">No records</p>');

export const VISIT_LOG_CSS = `
    .visit { border: 1px solid #cfdcd8; border-radius: 6px; margin-bottom: 14px; }
    .visit-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 7px 12px; background: #eef5f3; border-bottom: 1px solid #cfdcd8; border-radius: 6px 6px 0 0; break-after: avoid; }
    .visit-date { font-size: 13px; font-weight: bold; color: #1a5f4e; }
    .visit-gap { display: inline-block; width: 18px; }
    .visit-part { display: flex; gap: 12px; padding: 8px 12px; break-inside: avoid; }
    .visit-part + .visit-part { border-top: 1px solid #e6ecea; }
    .visit-label { width: 105px; flex-shrink: 0; font-size: 9px; font-weight: bold; letter-spacing: 0.5px; text-transform: uppercase; color: #5b726c; padding-top: 2px; }
    .visit-value { flex: 1; min-width: 0; font-size: 12px; line-height: 1.55; white-space: pre-line; overflow-wrap: anywhere; }
    .visit-value table.med-table { white-space: normal; font-size: 11px; }
    .visit-value table.med-table th, .visit-value table.med-table td { border: 0; border-bottom: 1px solid #e6ecea; padding: 3px 10px 5px 0; vertical-align: top; }
    .visit-value table.med-table th { background: none; font-size: 9px; color: #5b726c; }
    .visit-value table.med-table tbody tr:last-child td { border-bottom: 0; }
    .visit-none { color: #888; }
    /* The signature never starts a page on its own: the end of the log goes with it. */
    .visit:last-child, .visit:last-child .visit-part:last-child { break-after: avoid; }
    .visit + .footer { break-before: avoid; }
`;

// Added after the A4 styles when printing on A5 (148 × 210 mm).
export const A5_CSS = `
    @page { size: A5; margin: 9mm 8mm; }
    body { font-size: 10px; }

    .header { padding-bottom: 6px; margin-bottom: 6px; border-bottom-width: 2px; align-items: center; }
    .logo-block { display: grid; grid-template-columns: auto auto; column-gap: 8px; align-items: center; min-width: 0; }
    .logo-block img { grid-row: span 2; height: 32px; margin: 0; }
    .logo-block .brand { font-size: 13px; letter-spacing: 0.5px; }
    .logo-block .tagline { font-size: 8px; }
    .contact-block { font-size: 8px; line-height: 1.45; max-width: 58%; }
    .contact-block .reg { font-size: 7.5px; }

    .title { font-size: 11.5px; margin: 4px 0 8px; letter-spacing: 0.3px; }
    .info-grid { column-gap: 10px; margin-bottom: 6px; }
    .info-left, .info-right { padding: 0; }
    .info-row { font-size: 9.5px; margin-bottom: 2px; }
    .info-label { min-width: 62px; }
    .section-title { font-size: 10px; margin: 6px 0 4px; }

    table.grid { font-size: 9px; }
    table.grid th, table.grid td { padding: 2px 4px; }

    .visit { margin-bottom: 8px; border-radius: 4px; }
    .visit-head { flex-wrap: wrap; gap: 4px 10px; padding: 4px 8px; font-size: 9px; border-radius: 4px 4px 0 0; }
    .visit-date { font-size: 11px; }
    .visit-gap { width: 10px; }
    .visit-part { display: block; padding: 5px 8px; }
    .visit-label { width: auto; font-size: 8px; padding: 0 0 2px; }
    .visit-value { font-size: 10px; line-height: 1.45; }
    .med-list { white-space: normal; padding-left: 14px; }
    .med-list li { margin-bottom: 3px; break-inside: avoid; }
    .med-note { color: #444; }

    .footer { margin-top: 14px; padding-top: 4px; }
    .sig-line { width: 130px; margin-top: 24px; }
    .sig-block .doctor-name { font-size: 10px; }
    .sig-block .reg { font-size: 8px; }
`;
