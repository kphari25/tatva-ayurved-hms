// Diet Module helpers: which patients can be picked, and the printed sheet /
// WhatsApp text for a saved plan.
import { escapeHtml as esc, escapeHtmlMultiline as escLines } from './escapeHtml';
import { HOSPITAL } from './invoicePrint';
import { toLocalDate } from './whatsapp';

const MEALS = [
  ['breakfast', 'Breakfast'],
  ['mid_morning', 'Mid-Morning Snack'],
  ['lunch', 'Lunch'],
  ['evening_snack', 'Evening Snack'],
  ['dinner', 'Dinner'],
];

export const patientFullName = (p) => [p?.first_name, p?.last_name].filter(Boolean).join(' ').trim();

// Currently admitted in-patients — the same rule as Dashboard, Mess and
// Discharge Management.
export const isAdmittedIP = (p) =>
  p.patient_type === 'IP' && p.admission_status !== 'pending_admission' && p.admission_status !== 'discharged';

// Every word typed must appear somewhere in the name / IP / MRD number, so
// "kumar ravi" and extra spaces still find "Ravi  Kumar".
export const searchPatients = (patients, term) => {
  const words = String(term || '').toLowerCase().split(/\s+/).filter(Boolean);
  return patients
    .filter(p => {
      const haystack = [patientFullName(p), p.ip_number, p.mrd_number, p.patient_number].join(' ').toLowerCase();
      return words.every(w => haystack.includes(w));
    })
    .sort((a, b) => patientFullName(a).localeCompare(patientFullName(b)));
};

const fmtDate = (d) => (d ? toLocalDate(d).toLocaleDateString('en-IN') : '');

export const dietPlanMessage = (plan) => {
  const lines = [
    `Dear ${plan.patient_name}, here is your diet plan from ${HOSPITAL.name}.`,
    '',
    `Diet type: ${plan.diet_type}`,
    plan.calories_target ? `Calories target: ${plan.calories_target} kcal` : '',
    plan.start_date ? `From: ${fmtDate(plan.start_date)}${plan.end_date ? ` to ${fmtDate(plan.end_date)}` : ''}` : '',
    plan.allergies ? `Allergies: ${plan.allergies}` : '',
    plan.restrictions ? `Restrictions: ${plan.restrictions}` : '',
  ].filter((line, i) => i < 2 || line);

  MEALS.forEach(([key, label]) => {
    if (plan[key]?.trim()) lines.push('', `*${label}*`, plan[key].trim());
  });
  if (plan.notes?.trim()) lines.push('', '*Notes*', plan.notes.trim());
  lines.push('', `- ${HOSPITAL.name}, ${HOSPITAL.phone}`);
  return lines.join('\n');
};

// `patient` may be undefined (record since deleted) — the plan's own name is used.
export const buildDietPlanHTML = (plan, patient) => {
  const info = [
    ['Name', plan.patient_name],
    patient && ['Age & Sex', `${patient.age || '—'} yrs, ${patient.gender || '—'}`],
    patient && ['MRD No', patient.mrd_number || patient.patient_number || '—'],
    patient?.ip_number && ['IP No', patient.ip_number],
    ['From', fmtDate(plan.start_date) || '—'],
    plan.end_date && ['To', fmtDate(plan.end_date)],
  ].filter(Boolean);

  const details = [
    ['Diet Type', plan.diet_type],
    ['Calories Target', plan.calories_target ? `${plan.calories_target} kcal` : ''],
    ['Allergies', plan.allergies],
    ['Restrictions', plan.restrictions],
  ].filter(([, value]) => value);

  const meals = MEALS.filter(([key]) => plan[key]?.trim());

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Diet Plan – ${esc(plan.patient_name)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: Arial, sans-serif; font-size: 14px; line-height: 1.4; color: #000; background: #fff; }
    @page { size: A4; margin: 15mm 12mm; }
    @media screen { body { padding: 15mm 12mm; } }
    @media print { body { -webkit-print-color-adjust: exact; print-color-adjust: exact; } }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #1a5f4e; padding-bottom: 10px; margin-bottom: 12px; }
    .header img { height: 64px; margin-bottom: 4px; }
    .brand { font-size: 21px; font-weight: bold; letter-spacing: 1px; color: #1a5f4e; }
    .tagline { font-size: 11px; color: #666; }
    .info td { padding: 0 0 4px; }
    .info td:first-child { font-weight: bold; padding-right: 6px; white-space: nowrap; }
    .title { text-align: center; font-size: 19px; font-weight: bold; text-decoration: underline; margin: 4px 0 14px; letter-spacing: 1px; }
    table.grid { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
    table.grid th, table.grid td { border: 1px solid #aaa; padding: 7px 9px; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
    table.grid th { background: #f0f0f0; width: 170px; }
    table.grid tr { break-inside: avoid; }
    .section-title { font-weight: bold; margin-bottom: 4px; }
    .page-footer { text-align: center; font-size: 11px; color: #555; border-top: 6px solid #1a5f4e; padding-top: 8px; margin-top: 40px; break-inside: avoid; }
  </style>
</head>
<body>
  <div class="header">
    <div>
      <img src="/logo.png" alt="" onerror="this.style.display='none'">
      <div class="brand">TATVA AYURVED</div>
      <div class="tagline">${esc(HOSPITAL.tagline)}</div>
    </div>
    <table class="info">
      ${info.map(([label, value]) => `<tr><td>${esc(label)}</td><td>: ${esc(value)}</td></tr>`).join('')}
    </table>
  </div>

  <div class="title">DIET PLAN</div>

  ${details.length ? `<table class="grid">
    ${details.map(([label, value]) => `<tr><th>${label}</th><td>${esc(value)}</td></tr>`).join('')}
  </table>` : ''}

  ${meals.length ? `<div class="section-title">Daily Meal Plan</div>
  <table class="grid">
    ${meals.map(([key, label]) => `<tr><th>${label}</th><td>${escLines(plan[key].trim())}</td></tr>`).join('')}
  </table>` : ''}

  ${plan.notes?.trim() ? `<div class="section-title">Additional Notes</div><p>${escLines(plan.notes.trim())}</p>` : ''}

  <div class="page-footer">
    ${HOSPITAL.address} &nbsp;|&nbsp; ${HOSPITAL.phone} &nbsp;|&nbsp; ${HOSPITAL.website}<br>
    Reg No: ${HOSPITAL.regNo}
  </div>
</body>
</html>`;
};
