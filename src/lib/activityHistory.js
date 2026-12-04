// One date-wise history of a patient's logged activities, gathered from the
// OP Visit Log, the IP Vitals & Daily Log and the IP Follow ups. Pure
// functions only (no Firestore, no DOM) — see activityHistoryExport.js for
// loading and downloading.
import { escapeHtml as esc } from './escapeHtml';
import { formatDateOnly, todayLocalDateStr } from './formatDate';

export const ACTIVITY_SOURCES = {
  op: 'OP Visit',
  ip: 'IP Daily Log',
  followup: 'IP Follow up',
};

const VITALS = [
  ['bp_morning', 'BP Morning'], ['bp_evening', 'BP Evening'], ['temperature', 'Temperature'],
  ['pulse', 'Pulse'], ['spo2', 'SPO2'], ['weight', 'Weight'],
];

const text = (v) => String(v ?? '').trim();

const medicineLines = (items, fallback) => {
  const lines = (items || []).filter(i => i && i.item_name).map(i => {
    const details = [
      i.dose, i.frequency, i.days ? `${i.days} days` : '', i.instructions,
      Number(i.ml_used) > 0 ? `${i.ml_used} ml used` : '',
    ].map(text).filter(Boolean).join(', ');
    return details ? `${i.item_name} (${details})` : i.item_name;
  });
  if (lines.length) return lines;
  return text(fallback) ? [text(fallback)] : [];
};

const toActivity = (source, e) => ({
  source,
  type: ACTIVITY_SOURCES[source],
  date: text(e.date).slice(0, 10),
  time: text(e.time),
  created_at: text(e.created_at),
  day: e.total_days > 1 ? `Day ${e.day_number} of ${e.total_days}` : '',
  ...Object.fromEntries(VITALS.map(([key]) => [key, text(e[key])])),
  pain_score: text(e.pain_intensity_score),
  clinical_findings: text(e.clinical_findings),
  medicines: medicineLines(e.medicine_items, source === 'op' ? e.medication_notes : e.medicines_given),
  treatment: text(source === 'op' ? (e.treatment_notes || e.medicines_procedures) : e.treatment_performed),
  diet: text(e.diet),
  // "notes" is what the first version of follow-ups stored.
  doctors_notes: text(e.doctors_notes ?? e.notes),
  next_followup: text(e.next_followup_date),
  recorded_by: text(e.signed_by) || text(e.created_by),
});

// Oldest first; entries on the same date go by visit time, then by when they
// were recorded.
export const buildActivities = ({ opVisits = [], ipDaily = [], followUps = [] }) => [
  ...opVisits.map(e => toActivity('op', e)),
  ...ipDaily.map(e => toActivity('ip', e)),
  ...followUps.map(e => toActivity('followup', e)),
].sort((a, b) => a.date.localeCompare(b.date)
  || a.time.localeCompare(b.time)
  || a.created_at.localeCompare(b.created_at));

const fmtTime = (t) => {
  const [h, m] = String(t || '').split(':').map(Number);
  if (!t || Number.isNaN(h) || Number.isNaN(m)) return t || '';
  return `${String(h % 12 || 12).padStart(2, '0')}:${String(m).padStart(2, '0')}${h >= 12 ? 'PM' : 'AM'}`;
};

// "Treatment Days" creates entries ahead of time — say so for future dates.
const isUpcoming = (a, today) => a.date > today;

const patientName = (p) => `${p?.first_name || ''} ${p?.last_name || ''}`.trim();

const periodLabel = (activities) => {
  const dates = activities.map(a => a.date).filter(Boolean);
  if (!dates.length) return '';
  const [from, to] = [formatDateOnly(dates[0]), formatDateOnly(dates[dates.length - 1])];
  return from === to ? from : `${from} to ${to}`;
};

export const activityFileName = (patient, extension, today = todayLocalDateStr()) => {
  const who = String(patient?.mrd_number || patientName(patient) || 'patient').replace(/[^A-Za-z0-9-]+/g, '_');
  return `Activity-History-${who}-${today}.${extension}`;
};

// ── Excel ───────────────────────────────────────────────────────────────
const COLUMNS = [
  ['Date', 12], ['Time', 9], ['Type', 13], ['Treatment Day', 14],
  ...VITALS.map(([, label]) => [label, 12]),
  ['Pain Score', 10], ['Clinical Findings', 36], ['Medicines', 48], ['Treatment', 40],
  ['Diet', 28], ["Doctor's Notes", 40], ['Next Follow-up', 14], ['Recorded By', 24],
];

export const buildActivitySheet = (patient, activities, today = todayLocalDateStr()) => {
  const info = [
    ['Patient', patientName(patient)],
    ['MRD No', patient?.mrd_number || ''],
    ['IP No', patient?.ip_number || ''],
    ['Period', periodLabel(activities)],
    [],
  ];
  const rows = activities.map(a => [
    a.date, fmtTime(a.time), a.type,
    [a.day, isUpcoming(a, today) ? 'Upcoming' : ''].filter(Boolean).join(' - '),
    ...VITALS.map(([key]) => a[key]),
    a.pain_score, a.clinical_findings, a.medicines.join('\n'), a.treatment,
    a.diet, a.doctors_notes, a.next_followup, a.recorded_by,
  ]);
  return {
    rows: [...info, COLUMNS.map(([label]) => label), ...rows],
    widths: COLUMNS.map(([, wch]) => ({ wch })),
  };
};

// ── PDF page layout ─────────────────────────────────────────────────────
// A4 landscape at 96 dpi. The rows are laid out once here and then split into
// pages by activityHistoryExport.js, so no row is cut across two pages.
export const PAGE_W_PX = 1123;
export const PAGE_H_PX = 794;

const block = (label, value) => (value
  ? `<div><strong>${label}:</strong> ${esc(value).replace(/\r?\n/g, '<br>')}</div>`
  : '');

export const buildActivityHTML = (patient, activities, today = todayLocalDateStr()) => {
  let lastDate = null;
  const rows = activities.map(a => {
    const newDate = a.date !== lastDate;
    lastDate = a.date;
    const vitals = VITALS.map(([key, label]) => block(label, a[key])).join('') + block('Pain Score', a.pain_score);
    const notes = block('Findings', a.clinical_findings) + block('Notes', a.doctors_notes)
      + block('Diet', a.diet) + block('Next Follow-up', a.next_followup && formatDateOnly(a.next_followup));
    // The date is printed on every row (not row-spanned) so a page that starts
    // mid-date still shows which day it is.
    return `<tr class="${newDate ? 'new-date' : ''}">
      <td><strong>${esc(formatDateOnly(a.date)) || '—'}</strong>${a.time ? `<br>${esc(fmtTime(a.time))}` : ''}</td>
      <td><span class="tag ${a.source}">${a.type}</span>${a.day ? `<div class="muted">${esc(a.day)}</div>` : ''}${isUpcoming(a, today) ? '<div class="muted">Upcoming</div>' : ''}</td>
      <td>${vitals}</td>
      <td>${a.medicines.map(m => `<div>• ${esc(m)}</div>`).join('')}</td>
      <td>${esc(a.treatment).replace(/\r?\n/g, '<br>')}</td>
      <td>${notes}</td>
      <td>${esc(a.recorded_by)}</td>
    </tr>`;
  }).join('');

  const info = [
    ['Patient', patientName(patient).toUpperCase()],
    ['Age / Sex', [patient?.age, patient?.gender].filter(Boolean).join(' / ')],
    ['MRD No', patient?.mrd_number],
    ['IP No', patient?.ip_number],
    ['Period', periodLabel(activities)],
  ].filter(([, v]) => v).map(([l, v]) => `<span><strong>${l}:</strong> ${esc(v)}</span>`).join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { width: ${PAGE_W_PX}px; font-family: Arial, sans-serif; font-size: 11px; line-height: 1.4; color: #000; background: #fff; }
  .page { width: ${PAGE_W_PX}px; min-height: ${PAGE_H_PX}px; padding: 30px 34px; position: relative; background: #fff; }
  .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid #1a5f4e; padding-bottom: 6px; margin-bottom: 8px; }
  .brand { font-size: 18px; font-weight: bold; color: #1a5f4e; letter-spacing: 1px; }
  .title { font-size: 14px; font-weight: bold; }
  .info { display: flex; flex-wrap: wrap; gap: 4px 24px; margin-bottom: 8px; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { border: 1px solid #aaa; padding: 4px 6px; text-align: left; vertical-align: top; overflow-wrap: break-word; }
  th { background: #f0f0f0; }
  tr.new-date td { border-top: 2px solid #1a5f4e; }
  .tag { display: inline-block; font-weight: bold; }
  .tag.op { color: #1d4ed8; }
  .tag.ip { color: #1a5f4e; }
  .tag.followup { color: #7e22ce; }
  .muted { color: #666; font-size: 10px; }
  .page-no { position: absolute; right: 34px; bottom: 12px; font-size: 9px; color: #666; }
</style>
</head>
<body>
<div class="page">
  <div class="head"><div class="brand">TATVA AYURVED</div><div class="title">PATIENT ACTIVITY HISTORY</div></div>
  <div class="info">${info}</div>
  <table>
    <colgroup><col style="width:9%"><col style="width:9%"><col style="width:13%"><col style="width:21%"><col style="width:18%"><col style="width:20%"><col style="width:10%"></colgroup>
    <thead><tr><th>Date</th><th>Type</th><th>Vitals</th><th>Medicines</th><th>Treatment</th><th>Findings / Notes / Diet</th><th>Recorded By</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</div>
</body>
</html>`;
};

// Groups row heights into pages of at most `available` pixels, keeping every
// row whole. A row taller than a page gets a page to itself.
export const paginateRows = (heights, available) => {
  const pages = [];
  let used = 0;
  heights.forEach((h, i) => {
    if (!pages.length || used + h > available) {
      pages.push([]);
      used = 0;
    }
    pages[pages.length - 1].push(i);
    used += h;
  });
  return pages;
};
