import { formatDateOnly as fmtDate } from './formatDate.js';
import { escapeHtml as esc } from './escapeHtml.js';
import { fillPageScript } from './printFill.js';

const HOSPITAL = {
  address: 'Thekkuveedu Lane, Kannur Road, Kozhikode',
  phone: '9895112264, 0495 2766717',
  website: 'www.tatvaayurved.com',
  regNo: 'BFHP03-C110100-00061-2025',
};

const pad = (n) => String(n).padStart(2, '0');
const todayLabel = () => {
  const d = new Date();
  return fmtDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
};

// A5 is roughly half of A4, so margins, logo and base type are smaller there.
const PAPER = {
  A4: { w: 210, h: 297, v: 12, m: 12, logo: 78, font: 14, procedures: 35 },
  A5: { w: 148, h: 210, v: 8, m: 8, logo: 52, font: 12, procedures: 22 },
};

// Column widths in %, with and without the Date column. Percentages, not
// pixels, so the columns keep their shape when the type is scaled.
const columns = (withDate) => (withDate
  ? [['Sl', 6], ['Date', 14], ['Medicine', 23], ['Dose', 11], ['Frequency', 16], ['Instructions', 21], ['Days', 9]]
  : [['Sl', 7], ['Medicine', 28], ['Dose', 13], ['Frequency', 18], ['Instructions', 25], ['Days', 9]]);

const table = (items, withDate) => {
  const cols = columns(withDate);
  const rows = items.map((r, i) => `
      <tr>
        <td>${i + 1}</td>
        ${withDate ? `<td>${fmtDate(r.date)}</td>` : ''}
        <td>${esc(r.item_name)}</td>
        <td>${esc(r.dose)}</td>
        <td>${esc(r.frequency)}</td>
        <td>${esc(r.instructions)}</td>
        <td>${esc(r.days)}</td>
      </tr>`).join('');
  return `
  <table class="grid">
    <thead><tr>${cols.map(([label, width]) => `<th style="width:${width}%;">${label}</th>`).join('')}</tr></thead>
    <tbody>${rows || `<tr><td colspan="${cols.length}" style="text-align:center;color:#888;">No medications recorded</td></tr>`}</tbody>
  </table>`;
};

// Free text from the IP Case Sheet, one row per line. It is a table so that a
// long list splits across pages with its heading repeated (see printFill.js).
const notes = (heading, text) => {
  const lines = String(text || '').split('\n').map(l => l.trimEnd()).filter(l => l.trim());
  if (!lines.length) return '';
  return `
  <table class="grid notes">
    <thead><tr><th>${heading}</th></tr></thead>
    <tbody>${lines.map(l => `<tr><td>${esc(l)}</td></tr>`).join('')}</tbody>
  </table>`;
};

// `caseSheet` is passed only when the user chose to include it.
const caseSheetSections = (caseSheet) => {
  if (!caseSheet) return '';
  const reports = (caseSheet.investigation_attachments || [])
    .map(a => {
      const day = a.uploaded_at ? fmtDate(a.uploaded_at) : '';
      return `${a.report_type || 'Report'}${day ? ` (${day})` : ''}`;
    }).join(', ');
  const investigations = [caseSheet.investigations, reports && `Reports on file: ${reports}`].filter(Boolean).join('\n');
  return notes('Investigations', investigations) + notes('Procedures', caseSheet.procedure);
};

// `procedures` and `reviewDays` are optional sections: null leaves one off the
// print, an empty string prints it blank to write in by hand.
export const buildPrescriptionHTML = ({
  patient, patientName, entries, pageSize = 'A4', dischargeMedicines = [], dischargeDate = '', doctor = {}, procedures = null, reviewDays = null, caseSheet = null,
}) => {
  const paper = PAPER[pageSize] || PAPER.A4;
  const widthMm = paper.w - 2 * paper.m;
  // A few mm short of the printable height, so rounding in the print engine
  // never pushes the footer onto a second page.
  const availableMm = paper.h - 2 * paper.v - 3;

  const rows = entries.flatMap(entry => (entry.medicine_items || [])
    .filter(item => item.item_name)
    .map(item => ({ ...item, date: entry.date })));

  const dates = entries.map(e => e.date).filter(Boolean).sort();
  const dateLabel = dates.length === 0 ? ''
    : dates[0] === dates[dates.length - 1] ? fmtDate(dates[0])
    : `${fmtDate(dates[0])} – ${fmtDate(dates[dates.length - 1])}`;

  const info = [
    ['Name', patientName],
    ['Age &amp; Sex', `${patient?.age || '—'} yrs, ${patient?.gender || '—'}`],
    ['MRD No', patient?.mrd_number || patient?.patient_number || '—'],
    ...(patient?.ip_number ? [['IP No', patient.ip_number]] : []),
    ['Date', dateLabel || todayLabel()],
  ];

  // Text outside the table grows half as fast as the table itself.
  const soft = (px) => `calc(${px}px * (1 + (var(--s, 1) - 1) * 0.5))`;
  const sized = (px) => `calc(${px}px * var(--s, 1))`;

  const typedProcedures = String(procedures ?? '').trim();
  const typedReviewDays = String(reviewDays ?? '').trim();
  const reviewText = typedReviewDays
    ? `${esc(typedReviewDays)} ${typedReviewDays === '1' ? 'day' : 'days'}`
    : '________ days';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Prescription – ${esc(patientName)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    /* Full-page-tall flex column, so the signature and address sit at the
       bottom of the sheet. */
    body { font-family: Arial, sans-serif; font-size: ${paper.font}px; line-height: 1.4; color: #000; background: #fff; display: flex; flex-direction: column; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    /* The on-screen preview is laid out like the sheet of paper. */
    @media screen { body { width: ${paper.w}mm; min-height: ${paper.h}mm; padding: ${paper.v}mm ${paper.m}mm; } }
    @media print { body { min-height: ${availableMm}mm; } }
    @page { size: ${pageSize}; margin: ${paper.v}mm ${paper.m}mm; }
    .page-content { flex: 1 0 auto; }
    /* Longer prescriptions: one box per printed page (see printFill.js), the
       footer pushed to the bottom of the last one. */
    body.paged { display: block; }
    .sheet { display: flex; flex-direction: column; height: ${availableMm}mm; break-after: page; page-break-after: always; }
    .sheet:last-of-type { break-after: auto; page-break-after: auto; }
    .sheet > * { flex-shrink: 0; }
    .sheet .print-footer { margin-top: auto; }
    .sheet.measure { height: auto; }
    .sheet.measure .print-footer { margin-top: 16px; }
    @media screen { .sheet + .sheet { margin-top: ${2 * paper.v}mm; } }
    @media print { body.paged { min-height: 0; } }
    .header { display: flex; justify-content: space-between; align-items: center; gap: 4mm; border-bottom: 3px solid #1a5f4e; padding-bottom: 3mm; margin-bottom: 3mm; }
    /* logo.png has a wide empty margin around the mark; crop to the artwork. */
    .logo { width: ${paper.logo}mm; height: ${(paper.logo * 355 / 600).toFixed(2)}mm; overflow: hidden; flex-shrink: 0; }
    .logo img { display: block; width: 143%; margin: -15.8% 0 0 -21.7%; }
    .logo .fallback { display: none; font-size: 26px; font-weight: bold; color: #1a5f4e; }
    .logo.failed img { display: none; }
    .logo.failed .fallback { display: block; }
    .patient-block { font-size: ${soft(paper.font)}; border-collapse: collapse; }
    .patient-block td { padding: 0 0 4px; vertical-align: top; }
    .patient-block .info-label { font-weight: bold; padding-right: 6px; white-space: nowrap; }
    .title { text-align: center; font-size: ${soft(paper.font + 6)}; font-weight: bold; text-decoration: underline; margin: 4px 0 8px; letter-spacing: 1px; }
    table.grid { width: 100%; table-layout: fixed; border-collapse: collapse; margin: 6px 0 10px; font-size: ${sized(paper.font)}; }
    table.grid th, table.grid td { border: 1px solid #aaa; padding: ${sized(6)} 5px; text-align: left; vertical-align: middle; overflow-wrap: break-word; }
    table.grid th { background: #f0f0f0; font-weight: bold; }
    table.grid tbody td { padding-top: calc(${sized(6)} + var(--rp, 0px)); padding-bottom: calc(${sized(6)} + var(--rp, 0px)); }
    table.grid tr { break-inside: avoid; page-break-inside: avoid; }
    /* Case sheet text: lines of one block, so no rules between them and no
       stretching to fill the page. */
    table.grid.notes tbody td { border-top: 0; border-bottom: 0; padding: 2px 8px; white-space: pre-wrap; }
    table.grid.notes tbody tr:first-child td { padding-top: 6px; }
    table.grid.notes tbody tr:last-child td { padding-bottom: 6px; border-bottom: 1px solid #aaa; }
    /* Procedures the doctor decides on after examining the patient: typed text,
       or an empty box to write in by hand. */
    .procedures { margin-top: 10px; break-inside: avoid; page-break-inside: avoid; }
    .procedures .box { border: 1px solid #aaa; min-height: ${paper.procedures}mm; margin-top: 4px; padding: 6px 8px; font-size: ${soft(paper.font)}; white-space: pre-wrap; overflow-wrap: break-word; }
    .section-title { font-weight: bold; font-size: ${sized(paper.font)}; margin-top: 10px; }
    /* A little padding of its own: the right-aligned doctor's name otherwise
       sits against the printable edge, where it can be clipped. */
    .print-footer { flex-shrink: 0; margin-top: 16px; padding: 0 3mm; break-inside: avoid; page-break-inside: avoid; }
    .sig-block { text-align: right; margin-bottom: 14px; }
    .sig-block .doctor-name { font-weight: bold; font-size: ${soft(paper.font)}; margin-top: 4px; }
    .sig-block .reg { font-size: ${soft(11)}; color: #555; }
    .sig-block .sig-label { font-size: ${soft(11)}; }
    .sig-line { border-top: 1px solid #000; width: 200px; margin-top: 50px; margin-left: auto; }
    .page-footer { text-align: center; font-size: 11px; color: #555; padding-top: 8px; }
    .footer-bar { height: 6px; background: #1a5f4e; margin-top: 10px; }
  </style>
</head>
<body>
  <div class="page-content">
  <div class="header">
    <div class="logo">
      <img src="/logo.png" alt="Tatva Ayurved" onerror="this.parentNode.className='logo failed'">
      <div class="fallback">TATVA AYURVED</div>
    </div>
    <table class="patient-block">
      ${info.map(([label, value]) => `<tr><td class="info-label">${label}</td><td>: ${esc(value)}</td></tr>`).join('\n      ')}
    </table>
  </div>

  <div class="title">PRESCRIPTION</div>
  ${table(rows, entries.length > 1)}
  ${dischargeMedicines.length > 0 ? `
  <div class="section-title">Advised on Discharge${dischargeDate ? ` (${fmtDate(dischargeDate)})` : ''}</div>
  ${table(dischargeMedicines, false)}` : ''}
  ${caseSheetSections(caseSheet)}
  ${procedures !== null ? `<div class="procedures">
    <div class="section-title" style="margin-top:0;">Procedures Advised</div>
    <div class="box">${esc(typedProcedures)}</div>
  </div>` : ''}
  ${reviewDays !== null ? `<div class="section-title review">Review after: ${reviewText}</div>` : ''}
  </div>

  <div class="print-footer">
    <div class="sig-block">
      <div class="sig-line"></div>
      ${doctor.name ? `<p class="doctor-name">Dr. ${esc(doctor.name)}</p>` : ''}
      ${doctor.designation ? `<p class="reg">${esc(doctor.designation)}</p>` : ''}
      ${doctor.registration ? `<p class="reg">Reg No: ${esc(doctor.registration)}</p>` : ''}
      <p class="sig-label">Signature of Physician</p>
    </div>
    <div class="footer-bar"></div>
    <div class="page-footer">
      ${HOSPITAL.address} &nbsp;|&nbsp; ${HOSPITAL.phone} &nbsp;|&nbsp; ${HOSPITAL.website}<br>
      Reg No: ${HOSPITAL.regNo}
    </div>
  </div>
${fillPageScript({ availableMm, widthMm })}
</body>
</html>`;
};
