// A doctor's appointments for the day as WhatsApp template messages: the 7:00 AM
// daily schedule, and the notice sent when an appointment is added or moved.
// Pure, and imported by both the browser and the server (api/cron-doctor-schedule.js),
// so imports carry the .js extension.
//
// Template variables can't hold line breaks, so appointments are numbered and joined with " | ".
import { durationOf, toMinutes, fmtClock } from './appointmentDuration.js';
import { normalizeDocName } from './doctorList.js';
import { withDrPrefix } from './formatDoctorName.js';

// Wording to submit in WhatsApp Manager (category: Utility) — must match exactly.
export const DOCTOR_SCHEDULE_TEMPLATES = {
  daily: {
    name: 'doctor_daily_schedule',
    body: 'Good morning {{1}}, your schedule at Tatva Ayurved for {{2}} has {{3}}: {{4}}',
  },
  update: {
    name: 'doctor_schedule_update',
    body: 'Hello {{1}}, schedule update at Tatva Ayurved: {{2}}. Patient: {{3}} ({{4}}). Date: {{5}} at {{6}}.',
  },
};

// The same 7:00 AM message with one appointment per line. A variable can't hold a line
// break but the template body can, so each appointment gets its own variable. Meta needs
// every variable filled, so there is one template per size and the smallest that fits is
// used (an unused slot shows "-"). Submit each in WhatsApp Manager (Utility), wording exact:
//   doctor_daily_schedule_N:  "Good morning {{1}}, your schedule at Tatva Ayurved for {{2}} has {{3}}:"
//   then a blank line, one line per slot {{4}} to {{N+3}}, a blank line, and "Have a good day."
export const DAILY_LIST_SIZES = [3, 6, 9, 12];
export const dailyListTemplateBody = (size) => [
  'Good morning {{1}}, your schedule at Tatva Ayurved for {{2}} has {{3}}:',
  '',
  ...Array.from({ length: size }, (_, i) => `{{${i + 4}}}`),
  '',
  'Have a good day.',
].join('\n');

const MAX_PARAM = 900; // WhatsApp allows 1024 characters in a variable

export const dateLabel = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
export const shortDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
  day: 'numeric', month: 'short', timeZone: 'UTC',
});
export const timeLabel = (time) => {
  const m = toMinutes(time);
  return m === null ? 'time not set' : fmtClock(m);
};
// A variable may not contain line breaks, tabs or 4+ spaces in a row.
export const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export const isAppointmentOfDoctor = (apt, doctor) => {
  if (apt.doctorId && doctor.id && apt.doctorId === doctor.id) return true;
  return !!apt.doctorName && normalizeDocName(apt.doctorName) === normalizeDocName(doctor.name);
};

// "7:00 AM-8:00 AM" -> "7:00-8:00 AM" when both ends share AM/PM, to keep each line short.
const spanLabel = (start, end) => {
  const s = fmtClock(start);
  const e = fmtClock(end);
  return s.slice(-2) === e.slice(-2) ? `${s.slice(0, -3)}-${e}` : `${s}-${e}`;
};

// The patient's name only: the MRD / IP number the Scheduling page appends is dropped,
// and "Mr.Sujith" becomes "Mr. Sujith".
export const cleanPatientName = (p) => oneLine(p)
  .replace(/\s*\b(?:MRD|IPNO|IP\s*NO)\b\s*[:.#-]?\s*[\w-]*\s*\/?/gi, ' ')
  .replace(/\b(Mr|Mrs|Ms|Dr|Master|Baby)\.(?=\S)/gi, '$1. ')
  .replace(/[\s/,-]+$/, '')
  .replace(/\s+/g, ' ')
  .trim();

// One line per appointment: the time slot in bold (WhatsApp *bold*), then the patient.
export const sessionText = (a) => {
  const start = toMinutes(a.time);
  const when = start === null ? 'Time not set' : spanLabel(start, start + durationOf(a));
  return `*${when}* - ${cleanPatientName(a.patient) || 'Patient'}`;
};

// The doctor's live (not cancelled) appointments of one date, earliest first.
export const doctorDay = (appointments, doctor, date) => appointments
  .filter(a => a.date === date && a.status !== 'cancelled' && isAppointmentOfDoctor(a, doctor))
  .sort((a, b) => (toMinutes(a.time) ?? Infinity) - (toMinutes(b.time) ?? Infinity));

// The 7:00 AM message from its ready-made lines; null when there are none. With
// { perLine: true } the lines go one per variable (see DAILY_LIST_SIZES).
export const buildDailyTemplate = (name, date, lines, { perLine = false, noun = 'appointment' } = {}) => {
  if (lines.length === 0) return null;
  const total = `${lines.length} ${noun}${lines.length === 1 ? '' : 's'}`;
  if (perLine) {
    const top = DAILY_LIST_SIZES[DAILY_LIST_SIZES.length - 1];
    const slots = lines.length <= top ? lines : [...lines.slice(0, top - 1), `+${lines.length - (top - 1)} more - see the Scheduling page`];
    const size = DAILY_LIST_SIZES.find(n => n >= slots.length);
    return {
      name: `doctor_daily_schedule_${size}`,
      params: [name, dateLabel(date), total, ...slots, ...Array(size - slots.length).fill('-')],
      count: lines.length,
    };
  }
  let list = lines.join(' | ');
  if (list.length > MAX_PARAM) {
    let shown = lines.length;
    while (shown > 1 && `${lines.slice(0, shown).join(' | ')} | +${lines.length - shown} more`.length > MAX_PARAM) shown -= 1;
    list = `${lines.slice(0, shown).join(' | ')} | +${lines.length - shown} more - see the Scheduling page`;
  }
  return { name: DOCTOR_SCHEDULE_TEMPLATES.daily.name, params: [name, dateLabel(date), total, list], count: lines.length };
};

export const buildDoctorDailyTemplate = (doctor, date, appointments, { perLine = false } = {}) =>
  buildDailyTemplate(withDrPrefix(doctor.name), date, doctorDay(appointments, doctor, date).map(sessionText), { perLine });

// The notice when an appointment is added or moved. `kind` is 'new', 'rescheduled'
// or 'reassigned' (taken off this doctor); `before` is the earlier version of a moved one.
export const buildDoctorUpdateTemplate = (doctor, kind, apt, before) => {
  let change = 'New appointment';
  if (kind === 'rescheduled') {
    change = `Rescheduled${before?.date ? ` (was ${shortDate(before.date)} at ${timeLabel(before.time)})` : ''}`;
  } else if (kind === 'reassigned') {
    change = 'Appointment moved to another doctor';
  }
  return {
    name: DOCTOR_SCHEDULE_TEMPLATES.update.name,
    params: [
      withDrPrefix(doctor.name),
      change,
      oneLine(apt.patient) || 'Patient',
      oneLine([apt.type, apt.therapy_room].filter(Boolean).join(', ')) || '-',
      dateLabel(apt.date),
      timeLabel(apt.time),
    ],
  };
};

// What an edit means for each doctor: who is told, and how. `before` is the stored
// appointment (null when new), `after` the saved one. Nothing for past dates,
// cancelled appointments, or edits that changed nothing the doctor cares about.
export const doctorNotices = (before, after, today) => {
  if (!after || after.status === 'cancelled' || !after.date || after.date < today) return [];
  const doctorOf = (a) => (a && a.doctorName ? { id: a.doctorId || '', name: a.doctorName } : null);
  const next = doctorOf(after);
  const prev = before && before.status !== 'cancelled' ? doctorOf(before) : null;
  const sameDoctor = next && prev && (prev.id && next.id ? prev.id === next.id : normalizeDocName(prev.name) === normalizeDocName(next.name));
  const notices = [];
  if (next) {
    if (!before) notices.push({ doctor: next, kind: 'new' });
    else if (!sameDoctor) notices.push({ doctor: next, kind: 'new' });
    else if (before.date !== after.date || toMinutes(before.time) !== toMinutes(after.time)) notices.push({ doctor: next, kind: 'rescheduled', before });
  }
  if (prev && !sameDoctor && before.date >= today) notices.push({ doctor: prev, kind: 'reassigned' });
  return notices;
};
