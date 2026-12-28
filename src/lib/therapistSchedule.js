// A therapist's sessions as WhatsApp messages: the 7:00 AM daily schedule, the
// notice when a session is added or moved, and the text for sending by hand.
// Uses the same approved templates as the doctors (their wording names no role).
// Pure, and imported by both the browser and the server
// (api/cron-doctor-schedule.js), so imports carry the .js extension.
import { toMinutes } from './appointmentDuration.js';
import { therapistIdsOf } from './therapyAvailability.js';
import { findPerson } from './leaveRules.js';
import {
  DOCTOR_SCHEDULE_TEMPLATES, buildDailyTemplate, sessionText, dateLabel, shortDate, timeLabel, oneLine,
} from './doctorSchedule.js';

// Therapists are logins (users); their WhatsApp number is on the HR employee
// record of the same name. The login's own number is used if HR has none.
export const therapistContacts = (therapistUsers, hrRows) => {
  const staff = hrRows.filter(e => e.isActive !== false && e.phone).map(e => ({
    ids: [e.id],
    name: `${e.first_name || ''} ${e.last_name || ''}`.trim() || e.name || '',
    phone: e.phone,
  }));
  return therapistUsers.filter(u => u.isActive !== false).map(u => {
    const name = u.name || u.email || '';
    return { id: u.id, name, phone: findPerson(staff, { name })?.phone || u.phone || '' };
  });
};

// The therapist's live (not cancelled) sessions of one date, earliest first.
export const therapistDay = (appointments, therapistId, date) => appointments
  .filter(a => a.date === date && a.status !== 'cancelled' && therapistIdsOf(a).includes(therapistId))
  .sort((a, b) => (toMinutes(a.time) ?? Infinity) - (toMinutes(b.time) ?? Infinity));

const therapySessionText = (a) => `${sessionText(a)}${a.therapy_room ? ` (${a.therapy_room})` : ''}`;

// The 7:00 AM message, or null when the therapist has nothing booked that day.
export const buildTherapistDailyTemplate = (therapist, date, appointments, { perLine = false } = {}) => {
  const day = therapistDay(appointments, therapist.id, date);
  return buildDailyTemplate(therapist.name, date, day.map(therapySessionText), { perLine, noun: 'session' });
};

export const buildTherapistDayMessage = (therapist, date, appointments) => {
  const day = therapistDay(appointments, therapist.id, date);
  return [
    `Hello ${therapist.name}, your schedule at Tatva Ayurved for ${dateLabel(date)}:`,
    '',
    ...(day.length ? day.map(therapySessionText) : ['No sessions are booked.']),
  ].join('\n');
};

// The notice for one therapist. `kind` is 'new', 'rescheduled' or 'removed'.
export const buildTherapistUpdateTemplate = (therapist, kind, apt, before) => {
  let change = 'New session';
  if (kind === 'rescheduled') {
    change = `Rescheduled${before?.date ? ` (was ${shortDate(before.date)} at ${timeLabel(before.time)})` : ''}`;
  } else if (kind === 'removed') {
    change = 'You are no longer on this session';
  }
  return {
    name: DOCTOR_SCHEDULE_TEMPLATES.update.name,
    params: [
      therapist.name,
      change,
      oneLine(apt.patient) || 'Patient',
      oneLine([apt.type, apt.therapy_room].filter(Boolean).join(', ')) || '-',
      dateLabel(apt.date),
      timeLabel(apt.time),
    ],
  };
};

// Who to tell about a saved appointment. `before` is null when it is new. Nothing
// for past dates, cancelled appointments, or edits a therapist wouldn't care about.
export const therapistNotices = (before, after, today) => {
  if (!after || after.status === 'cancelled' || !after.date || after.date < today) return [];
  const now = therapistIdsOf(after);
  const was = before && before.status !== 'cancelled' ? therapistIdsOf(before) : [];
  const moved = !!before && (before.date !== after.date || toMinutes(before.time) !== toMinutes(after.time));
  return [
    ...now.filter(id => !was.includes(id)).map(id => ({ id, kind: 'new' })),
    ...(moved ? now.filter(id => was.includes(id)).map(id => ({ id, kind: 'rescheduled' })) : []),
    ...(before?.date >= today ? was.filter(id => !now.includes(id)).map(id => ({ id, kind: 'removed' })) : []),
  ];
};
