// Diet Module helpers: which patients can be picked, and the printed sheet /
// WhatsApp text for a saved plan.
import { escapeHtml as esc, escapeHtmlMultiline as escLines } from './escapeHtml';
import { HOSPITAL } from './invoicePrint';
import { toLocalDate } from './whatsapp';

export const MEALS = [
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
const fmtLong = (d) => (d ? toLocalDate(d).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '');
const pad = (n) => String(n).padStart(2, '0');

// Local calendar date as YYYY-MM-DD (toISOString would give the UTC date, which
// is yesterday before 5:30 am in India).
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const addDays = (iso, n) => { const d = toLocalDate(iso); d.setDate(d.getDate() + n); return isoDate(d); };

// A plan runs for one or more days, each with its own menu. Plans saved before
// days existed hold one set of meals on the plan itself — read as a single day.
export const emptyDay = (date = '') => ({ date, breakfast: '', mid_morning: '', lunch: '', evening_snack: '', dinner: '', notes: '' });
export const dayHasContent = (day) => MEALS.some(([key]) => day[key]?.trim()) || !!day.notes?.trim();
export const dietPlanDays = (plan) => (Array.isArray(plan.days) && plan.days.length
  ? plan.days
  : [{ ...emptyDay(plan.start_date || ''), ...Object.fromEntries(MEALS.map(([key]) => [key, plan[key] || ''])) }]);

// A weekly template holds one menu for each weekday, Monday first. Applied from the
// day a patient checks in, each date gets the menu of its own weekday: check in on a
// Tuesday and Day 1 is Tuesday's menu, Day 2 Wednesday's, and so on.
export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const weekdayIndex = (iso) => (toLocalDate(iso).getDay() + 6) % 7; // Monday = 0

const menuOf = ({ date, number, ...menu }) => menu;
export const sameMenus = (a, b) => a.length === b.length && a.every((d, i) => JSON.stringify(menuOf({ ...emptyDay(), ...d })) === JSON.stringify(menuOf({ ...emptyDay(), ...b[i] })));

// `count` days from `start`, each with the menu of its weekday (week = 7 menus, Monday first).
export const weeklyDays = (week, start, count) =>
  Array.from({ length: count }, (_, i) => {
    const date = addDays(start, i);
    return { ...emptyDay(), ...menuOf(week[weekdayIndex(date)] || {}), date };
  });

// The same days, re-dated from \`start\` and cut or extended to \`count\` days. Days added past
// the end come from `week` (a weekly template's menus) when given, else are blank.
export const resizeDays = (days, start, count, week = null) =>
  Array.from({ length: count }, (_, i) => {
    const date = start ? addDays(start, i) : '';
    const added = week && date ? weeklyDays(week, date, 1)[0] : emptyDay();
    return { ...(days[i] || added), date };
  });

// Default diet plan template. It keeps only what carries from patient to patient —
// diet type, calories, notes and each day's menu. Patient, dates, allergies and
// restrictions are never part of it.
export const templateFromForm = (form) => ({
  diet_type: form.diet_type || 'Regular',
  calories_target: form.calories_target || '',
  notes: form.notes || '',
  // Weekly: exactly 7 menus, Monday to Sunday.
  weekly: !!form.weekly,
  days: form.days.map(({ date, number, ...menu }) => menu),
});

// A plan form with the template's content filled in, re-dated from the form's start date.
// A weekly template needs a start date to place its menus on: they are laid out from that
// date by weekday, for `count` days (default a week), and kept as `weekly_menus` so a later
// change of start date or length stays on the right weekdays. Without a start date (the
// template editor) its 7 menus come back as they are, flagged `weekly`.
export const applyTemplate = (form, template, { count } = {}) => {
  const menus = (template.days?.length ? template.days : [emptyDay()]).map(d => ({ ...emptyDay(), ...d }));
  const base = {
    ...form,
    diet_type: template.diet_type || form.diet_type,
    calories_target: template.calories_target || '',
    notes: template.notes || '',
  };
  if (template.weekly) {
    const week = Array.from({ length: 7 }, (_, i) => menus[i] || emptyDay());
    if (!form.start_date) return { ...base, weekly: true, weekly_menus: null, days: week.map(m => ({ ...m, date: '' })) };
    return { ...base, weekly: false, weekly_menus: week, days: weeklyDays(week, form.start_date, count || (form.days.length > 1 ? form.days.length : 7)) };
  }
  return { ...base, weekly: false, weekly_menus: null, days: resizeDays(menus, form.start_date, menus.length) };
};

// Just days from..to (1-based, inclusive) of a plan, for sending or printing part
// of it. Each keeps its own number so a single day still reads "Day 3 of 7".
export const selectDays = (plan, from, to) => {
  const all = dietPlanDays(plan);
  const a = Math.max(1, Math.min(from, all.length));
  const b = Math.max(a, Math.min(to, all.length));
  return { ...plan, total_days: all.length, days: all.slice(a - 1, b).map((d, i) => ({ ...d, number: a + i })) };
};

// Which day of the plan is on the given date (null if the date is outside it).
export const dayIndexOn = (days, iso) => { const i = days.findIndex(d => d.date === iso); return i >= 0 ? i : null; };

// WhatsApp chat text (used when the PDF send is not switched on): one block
// per day, cut short so the chat link stays within what WhatsApp accepts.
export const dietPlanMessage = (plan) => {
  const days = dietPlanDays(plan);
  const lines = [
    `Dear ${plan.patient_name}, here is your diet plan from ${HOSPITAL.name}.`,
    '',
    `Diet type: ${plan.diet_type}`,
    plan.calories_target ? `Calories target: ${plan.calories_target} kcal` : '',
    plan.allergies ? `Allergies: ${plan.allergies}` : '',
    plan.restrictions ? `Restrictions: ${plan.restrictions}` : '',
  ].filter((line, i) => i < 2 || line);

  const blocks = days.map((day, i) => {
    const out = [''];
    out.push((plan.total_days ?? days.length) > 1 ? `*Day ${day.number ?? i + 1}${day.date ? ` - ${fmtLong(day.date)}` : ''}*` : (day.date ? `From: ${fmtDate(day.date)}` : ''));
    MEALS.forEach(([key, label]) => { if (day[key]?.trim()) out.push(`${label}: ${day[key].trim().replace(/\n+/g, ', ')}`); });
    if (day.notes?.trim()) out.push(`Note: ${day.notes.trim()}`);
    return out.filter((l, j) => j === 0 || l).join('\n');
  });
  let used = lines.join('\n').length;
  let shown = 0;
  for (const block of blocks) {
    if (used + block.length > 1500 && shown > 0) break;
    lines.push(block);
    used += block.length;
    shown++;
  }
  if (shown < blocks.length) lines.push('', '(The remaining days are in the full plan we will share.)');
  if (plan.notes?.trim()) lines.push('', '*Notes*', plan.notes.trim());
  lines.push('', `- ${HOSPITAL.name}, ${HOSPITAL.phone}`);
  return lines.join('\n');
};

// "Oats, Green tea" / one dish per line → one line per dish. Commas inside
// brackets ("Dal (moong, toor)") stay together.
const dishes = (text) => String(text || '')
  .split(/\n|,(?![^(]*\))/)
  .map(x => x.trim())
  .filter(Boolean);

// Printed as a menu card — one A4 page per day, laid out like a restaurant menu
// (ivory card, gold double frame, serif type, one dish per line). \`patient\` may
// be undefined (record since deleted) — the plan's own name is used.
export const buildDietPlanHTML = (plan, patient) => {
  const days = dietPlanDays(plan);
  const heading = [plan.diet_type, plan.calories_target ? `${plan.calories_target} kcal` : ''].filter(Boolean).join('  ·  ');
  const avoid = [
    plan.allergies && `Allergies: ${esc(plan.allergies)}`,
    plan.restrictions && `Restrictions: ${esc(plan.restrictions)}`,
  ].filter(Boolean);

  const page = (day, i) => {
    const courses = MEALS.filter(([key]) => day[key]?.trim()).map(([key, label]) => ({ label, items: dishes(day[key]) }));
    const total = courses.reduce((n, c) => n + c.items.length, 0);
    const density = total > 30 ? 'tight' : total > 18 ? 'dense' : '';
    const notes = [day.notes, plan.notes].map(x => (x || '').trim()).filter(Boolean);
    return `
  <section class="page ${density}">
    <div class="frame"></div>
    <img class="logo" src="/logo.png" alt="" onerror="this.style.display='none'">
    <div class="brand">TATVA AYURVED</div>
    <div class="tagline">${esc(HOSPITAL.tagline)}</div>
    <div class="orn"><i></i></div>
    <div class="menu-title">Wellness Menu</div>
    <div class="day-line">${(plan.total_days ?? days.length) > 1 ? `Day ${day.number ?? i + 1} of ${plan.total_days ?? days.length}  ·  ` : ''}${esc(fmtLong(day.date))}</div>
    <div class="for">Specially prepared for</div>
    <div class="guest">${esc(plan.patient_name)}</div>
    ${[patient?.gender, patient?.ip_number].filter(Boolean).length ? `<div class="meta">${[patient.gender, patient.ip_number].filter(Boolean).map(esc).join(' · ')}</div>` : ''}
    ${heading ? `<div class="diet">${esc(heading)}</div>` : ''}
    <div class="orn small"><i></i></div>
    <div class="courses">
      ${courses.length ? courses.map(c => `<div class="course"><div class="course-name">${c.label}</div>${c.items.map(x => `<div class="dish">${esc(x)}</div>`).join('')}</div>`).join('<div class="sep"></div>') : '<div class="dish soft">The menu for this day will be confirmed.</div>'}
    </div>
    <div class="bottom">
      ${avoid.length ? `<div class="avoid">${avoid.join(' &nbsp;·&nbsp; ')}</div>` : ''}
      ${notes.map(n => `<div class="note">${escLines(n)}</div>`).join('')}
      <div class="orn small"><i></i></div>
      <div class="foot">${esc(HOSPITAL.address)}  ·  ${esc(HOSPITAL.phone)}  ·  ${esc(HOSPITAL.website)}</div>
      <div class="foot reg">Reg No: ${esc(HOSPITAL.regNo)}</div>
    </div>
  </section>`;
  };

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8">
  <title>Diet Plan – ${esc(plan.patient_name)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    @page { size: A4; margin: 0; }
    body { background: #f7f1e3; color: #2c2a25; font-family: Georgia, 'Palatino Linotype', 'Book Antiqua', Palatino, serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .page { position: relative; width: 210mm; height: 296.8mm; padding: 15mm 20mm 13mm; display: flex; flex-direction: column; align-items: center; text-align: center; background: #f7f1e3; overflow: hidden; break-after: page; page-break-after: always; }
    .page:last-child { break-after: auto; page-break-after: auto; }
    .frame { position: absolute; inset: 6mm; border: 1.6px solid #b08d3c; pointer-events: none; }
    .frame::after { content: ''; position: absolute; inset: 1.5mm; border: 0.6px solid #b08d3c; }
    .logo { height: 21mm; margin-bottom: 7px; }
    .brand { font-size: 19px; letter-spacing: 0.42em; padding-left: 0.42em; color: #8a6a22; font-weight: bold; }
    .tagline { font-size: 11px; font-style: italic; color: #7d7769; margin-top: 3px; letter-spacing: 0.05em; }
    .orn { display: flex; align-items: center; gap: 9px; width: 58%; margin: 12px 0; }
    .orn::before, .orn::after { content: ''; flex: 1; height: 1px; background: #b08d3c; }
    .orn i { width: 7px; height: 7px; background: #b08d3c; transform: rotate(45deg); flex: none; }
    .orn.small { width: 34%; margin: 10px 0; }
    .menu-title { font-size: 31px; font-style: italic; letter-spacing: 0.06em; color: #2c2a25; }
    .day-line { font-size: 12px; letter-spacing: 0.22em; text-transform: uppercase; color: #8a6a22; margin-top: 7px; }
    .for { font-size: 11px; font-style: italic; color: #7d7769; margin-top: 14px; }
    .guest { font-size: 22px; letter-spacing: 0.08em; margin-top: 2px; }
    .meta { font-size: 11px; color: #7d7769; margin-top: 3px; letter-spacing: 0.08em; }
    .diet { font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: #8a6a22; margin-top: 7px; }
    .courses { width: 100%; display: flex; flex-direction: column; align-items: center; }
    .course { width: 100%; }
    .course-name { font-size: 12px; letter-spacing: 0.34em; padding-left: 0.34em; text-transform: uppercase; color: #8a6a22; font-weight: bold; margin-bottom: 5px; }
    .dish { font-size: 15px; line-height: 1.55; overflow-wrap: anywhere; }
    .dish.soft { font-style: italic; color: #7d7769; margin-top: 30px; }
    .sep { width: 9px; height: 9px; margin: 11px 0 10px; position: relative; }
    .sep::before { content: ''; position: absolute; left: -26px; width: 61px; top: 4px; border-top: 1px solid #c9b27a; }
    .bottom { margin-top: auto; width: 100%; display: flex; flex-direction: column; align-items: center; }
    .avoid { font-size: 12px; font-style: italic; color: #5b5648; margin-bottom: 4px; }
    .note { font-size: 12px; font-style: italic; color: #5b5648; max-width: 135mm; margin-bottom: 3px; line-height: 1.45; }
    .foot { font-size: 10px; letter-spacing: 0.08em; color: #7d7769; }
    .foot.reg { margin-top: 2px; font-size: 9px; }
    .dense .dish { font-size: 13.5px; line-height: 1.4; }
    .dense .sep { margin: 8px 0 7px; }
    .tight .dish { font-size: 12.5px; line-height: 1.3; }
    .tight .sep { margin: 5px 0 5px; }
    .tight .course-name { margin-bottom: 2px; }
    .tight .orn { margin: 7px 0; }
    @media screen { body { background: #d8d2c2; } .page { margin: 0 auto 14px; } }
  </style>
</head>
<body>${days.map(page).join('')}
</body>
</html>`;
};
