// The OP Visit Log as printed: one full-width block per visit, so long text has
// room to run across the page. Details that weren't entered are left out. A4 is
// the full record (portrait, roomy); A5 is a compact summary (patient details in
// a strip, medicines as a list), not a shrunk A4. Paper 'A5' is portrait; 'A5L'
// is landscape, with each visit's parts side by side.
// The only signature is the physician's, at the foot of the case sheet.
// Entries must already be HTML-escaped (medicine items are escaped here by
// buildMedicineItemsTableHTML).
import { buildMedicineItemsTableHTML } from './medicineSummary';
import { withoutPrices } from './treatmentHistory';
import { escapeHtml } from './escapeHtml';

const part = (kind, label, value) => (value
  ? `<div class="visit-part visit-${kind}"><div class="visit-label">${label}</div><div class="visit-value">${value}</div></div>`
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
  const medicines = paper.startsWith('A5')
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
    ${part('findings', 'Clinical findings', v.clinical_findings)}
    ${part('medicines', 'Medication', medicines || v.medication_notes)}
    ${part('treatment', 'Treatment', withoutPrices(v.treatment_notes || v.medicines_procedures))}
    ${part('plan', 'Treatment plan / advice', v.treatment_plan)}
  </div>`;
};

export const buildVisitLogHTML = (visits, formatters) => (visits.length
  ? visits.map(v => visitBlock(v, formatters)).join('')
  : '<p class="visit-none">No records</p>');

export const VISIT_LOG_CSS = `
    .visit { border: 1px solid #7f9c94; border-radius: 6px; margin-bottom: 14px; }
    .visit-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 7px 12px; background: #eef5f3; border-bottom: 1px solid #7f9c94; border-radius: 6px 6px 0 0; break-after: avoid; }
    .visit-date { font-size: 14px; font-weight: bold; color: #1a5f4e; }
    .visit-gap { display: inline-block; width: 18px; }
    .visit-part { display: flex; gap: 12px; padding: 10px 12px; break-inside: avoid; }
    .visit-part + .visit-part { border-top: 1px solid #b5c2be; }
    .visit-label { width: 110px; flex-shrink: 0; font-size: 9.5px; font-weight: bold; letter-spacing: 0.5px; text-transform: uppercase; color: #222; padding-top: 2px; }
    .visit-value { flex: 1; min-width: 0; font-size: 13px; line-height: 1.6; white-space: pre-line; overflow-wrap: anywhere; }
    .visit-value table.med-table { white-space: normal; font-size: 12px; }
    .visit-value table.med-table th, .visit-value table.med-table td { border: 0; border-bottom: 1px solid #b5c2be; padding: 5px 10px 6px 0; vertical-align: top; }
    .visit-value table.med-table th { background: none; font-size: 10px; color: #222; }
    .visit-value table.med-table tbody tr:last-child td { border-bottom: 0; }
    .visit-none { color: #888; }
    /* The signature never starts a page on its own: the end of the log goes with it. */
    .visit:last-child, .visit:last-child .visit-part:last-child { break-after: avoid; }
    .visit + .footer { break-before: avoid; }
`;

// Added after the A4 styles when printing on A5, either way up.
const A5_BASE_CSS = `
    body { font-size: 10px; }

    .header { padding-bottom: 4px; margin-bottom: 4px; border-bottom-width: 2px; align-items: center; }
    .logo-block { display: grid; grid-template-columns: auto auto; column-gap: 8px; align-items: center; min-width: 0; }
    .logo-block img { grid-row: span 2; height: 30px; margin: 0; }
    .logo-block .brand { font-size: 13px; letter-spacing: 0.5px; }
    .logo-block .tagline { font-size: 8px; }
    .logo-block .tagline, .contact-block .reg, .sig-block .reg { color: #222; }
    .contact-block { font-size: 8px; line-height: 1.45; max-width: 58%; }
    .contact-block .reg { font-size: 7.5px; }

    .title { font-size: 11px; margin: 2px 0 5px; letter-spacing: 0.3px; }
    /* Patient details run on as one strip instead of two tall columns. */
    .info-grid { display: flex; flex-wrap: wrap; gap: 2px 16px; padding: 4px 8px; margin-bottom: 6px; border: 1px solid #7f9c94; border-radius: 4px; }
    .info-left, .info-right { display: contents; }
    .info-row { font-size: 9.5px; margin: 0; }
    .info-label { min-width: 0; }
    .section-title { font-size: 9.5px; margin: 4px 0; }

    table.grid { font-size: 9px; }
    table.grid th, table.grid td { padding: 2px 4px; }

    .visit { margin-bottom: 6px; border-radius: 4px; }
    .visit-head { flex-wrap: wrap; gap: 2px 10px; padding: 3px 8px; font-size: 9px; border-radius: 4px 4px 0 0; }
    .visit-date { font-size: 10.5px; }
    .visit-gap { width: 10px; }
    .visit-part { display: block; padding: 4px 8px; }
    .visit-label { width: auto; font-size: 7.5px; padding: 0 0 1px; }
    .visit-value { font-size: 9.5px; line-height: 1.35; }
    .med-list { white-space: normal; padding-left: 12px; }
    .med-list li { margin-bottom: 2px; break-inside: avoid; }
    .med-note { color: #000; }

    .footer { margin-top: 8px; padding-top: 2px; border-top-width: 1px; }
    .sig-line { width: 130px; margin-top: 22px; margin-bottom: 2px; }
    .sig-block .doctor-name { font-size: 9.5px; }
    .sig-block .reg { font-size: 7.5px; }
`;

const A5_PORTRAIT_CSS = `
    @page { size: A5 portrait; margin: 8mm; }
`;

// The wider page takes the contacts on one line and a visit's parts in a row.
const A5_LANDSCAPE_CSS = `
    @page { size: A5 landscape; margin: 7mm 8mm; }
    .contact-block { display: flex; flex-wrap: wrap; justify-content: flex-end; column-gap: 8px; max-width: 66%; line-height: 1.5; }
    .contact-block br { display: none; }
    .visit { display: flex; flex-wrap: wrap; break-inside: avoid; }
    .visit-head { flex-basis: 100%; }
    .visit-part { flex: 1 1 0; min-width: 0; }
    .visit-medicines { flex-grow: 1.5; }
    .visit-part + .visit-part { border-top: 0; border-left: 1px solid #b5c2be; }
`;

// Extra styles for each paper choice; A4 needs none.
export const PAPER_CSS = {
  A4: '',
  A5: A5_BASE_CSS + A5_PORTRAIT_CSS,
  A5L: A5_BASE_CSS + A5_LANDSCAPE_CSS,
};
