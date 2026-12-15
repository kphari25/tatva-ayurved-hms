// A doctor's appointments for the day as WhatsApp template messages: the 7:00 AM
// daily schedule, and the notice sent when an appointment is added or moved.
// Pure, and imported by both the browser and the server (api/cron-doctor-schedule.js),
// so imports carry the .js extension.
//
// Template variables can't hold line breaks, so appointments are joined with " | ".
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

const MAX_PARAM = 900; // WhatsApp allows 1024 characters in a variable

const dateLabel = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
const shortDate = (date) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
  day: 'numeric', month: 'short', timeZone: 'UTC',
});
const timeLabel = (time) => {
  const m = toMinutes(time);
  return m === null ? 'time not set' : fmtClock(m);
};
// A variable may not contain line breaks, tabs or 4+ spaces in a row.
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

export const isAppointmentOfDoctor = (apt, doctor) => {
  if (apt.doctorId && doctor.id && apt.doctorId === doctor.id) return true;
  return !!apt.doctorName && normalizeDocName(apt.doctorName) === normalizeDocName(doctor.name);
};

const sessionText = (a) => {
  const start = toMinutes(a.time);
  const when = start === null ? 'Time not set' : `${fmtClock(start)}-${fmtClock(start + durationOf(a))}`;
  const detail = [a.type, a.therapy_room].filter(Boolean).join(', ');
  return `${when} ${oneLine(a.patient) || 'Patient'}${detail ? ` (${oneLine(detail)})` : ''}`;
};

// The doctor's live (not cancelled) appointments of one date, earliest first.
export const doctorDay = (appointments, doctor, date) => appointments
  .filter(a => a.date === date && a.status !== 'cancelled' && isAppointmentOfDoctor(a, doctor))
  .sort((a, b) => (toMinutes(a.time) ?? Infinity) - (toMinutes(b.time) ?? Infinity));

// The 7:00 AM message. Returns null when the doctor has nothing booked that day.
export const buildDoctorDailyTemplate = (doctor, date, appointments) => {
  const day = doctorDay(appointments, doctor, date);
  if (day.length === 0) return null;
  const lines = day.map(sessionText);
  let list = lines.join(' | ');
  if (list.length > MAX_PARAM) {
    let shown = lines.length;
    while (shown > 1 && `${lines.slice(0, shown).join(' | ')} | +${lines.length - shown} more`.length > MAX_PARAM) shown -= 1;
    list = `${lines.slice(0, shown).join(' | ')} | +${lines.length - shown} more - see the Scheduling page`;
  }
  return {
    name: DOCTOR_SCHEDULE_TEMPLATES.daily.name,
    params: [withDrPrefix(doctor.name), dateLabel(date), `${day.length} appointment${day.length === 1 ? '' : 's'}`, list],
    count: day.length,
  };
};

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
