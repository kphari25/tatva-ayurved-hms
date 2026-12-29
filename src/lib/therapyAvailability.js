// Who (therapist) and what (therapy room) is taken at a given time. Used by the
// booking forms, so the same person or room can't be booked twice, and by Room
// Management. Times are minutes after midnight on the appointment's date.
import { SESSION_MINUTES, isTherapyType, durationOf, toMinutes, fmtClock } from './appointmentDuration.js';
import { actualTimes } from './sessionTimes.js';
import { THERAPY_ROOMS, currentRoomName, withCurrentRoom } from './rooms.js';

const pad2 = (n) => String(n).padStart(2, '0');
export const localDate = (d = new Date()) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const minutesOfDay = (d = new Date()) => d.getHours() * 60 + d.getMinutes();

export const therapistIdsOf = (a) => (a.therapistIds?.length ? a.therapistIds : (a.therapistId ? [a.therapistId] : []));

// The time an appointment really occupies, or null if it occupies none. Same
// rules as the Therapist Live Board: recorded Start / End times replace the
// booked ones, and a session running over stays busy until now.
export const occupiedSpan = (apt, now = new Date()) => {
  if (apt.status === 'cancelled') return null;
  const booked = toMinutes(apt.time);
  if (booked === null) return null;
  const actual = actualTimes(apt);
  const start = actual.start ?? booked;
  let end = actual.end ?? start + durationOf(apt);
  const running = actual.start !== null && actual.end === null && apt.date === localDate(now);
  if (running) end = Math.max(end, minutesOfDay(now) + 1);
  return { start, end };
};

// Appointments of one date, each with its span, earliest first.
export const bookingsOf = (appointments, now = new Date()) => appointments
  .flatMap(a => {
    const span = occupiedSpan(a, now);
    return span ? [{ ...withCurrentRoom(a), ...span }] : [];
  })
  .sort((a, b) => a.start - b.start);

// Bookings that overlap [start, end). Back-to-back sessions don't overlap.
export const overlapping = (bookings, start, end, excludeId) =>
  bookings.filter(b => b.id !== excludeId && b.start < end && b.end > start);

export const spanLabel = ({ start, end }) => `${fmtClock(start)} – ${fmtClock(end)}`;

// The slot a booking form is asking for, or null until a time is entered.
export const slotOf = (fields) => {
  const start = toMinutes(fields.time);
  return start === null || !fields.date ? null : { start, end: start + durationOf(fields) };
};

const normName = (s) => (s || '').trim().toLowerCase();

// Same person: by patient record where both bookings have one, else by name.
const samePatient = (fields, booking) => {
  const id = fields.patientId || fields.patient_id;
  if (id && booking.patient_id) return id === booking.patient_id;
  const name = normName(fields.patient);
  return !!name && name === normName(booking.patient);
};

// Consultations and follow-ups take up the doctor. Therapy sessions don't — one
// doctor can oversee several at once.
const needsDoctorInPerson = (a) => /consult|follow/i.test(a.type || '') && !therapistIdsOf(a).length;

// An error message if the patient, doctor, therapists or therapy room are
// already booked for the form's slot, else ''.
export const bookingConflict = (fields, appointments, excludeId, now = new Date()) => {
  const slot = slotOf(fields);
  if (!slot || fields.status === 'cancelled') return '';
  const clashes = overlapping(bookingsOf(appointments, now), slot.start, slot.end, excludeId);
  const messages = [];
  const own = clashes.find(b => samePatient(fields, b));
  if (own) messages.push(`${fields.patient || own.patient} already has an appointment ${spanLabel(own)}.`);
  if (fields.doctorName && needsDoctorInPerson(fields)) {
    const clash = clashes.find(b => normName(b.doctorName) === normName(fields.doctorName) && needsDoctorInPerson(b));
    if (clash && clash !== own) messages.push(`${fields.doctorName} is seeing ${clash.patient || 'another patient'} ${spanLabel(clash)}.`);
  }
  (fields.therapistIds || []).forEach((id, i) => {
    const clash = clashes.find(b => therapistIdsOf(b).includes(id));
    if (clash) messages.push(`${fields.therapistNames?.[i] || 'Therapist'} is busy ${spanLabel(clash)} with ${clash.patient || 'another patient'}.`);
  });
  if (fields.therapyRoom) {
    const clash = clashes.find(b => b.therapy_room === fields.therapyRoom);
    if (clash) messages.push(`${fields.therapyRoom} is booked ${spanLabel(clash)} for ${clash.patient || 'another patient'}.`);
  }
  return messages.join(' ');
};

// True when an edit leaves the date, time, length, therapists and room as they
// were — so an older double booking can still have its other details corrected.
export const sameSlot = (fields, original) => {
  if (!original) return false;
  const key = (a, room) => JSON.stringify([a.date, a.time, durationOf(a), [...therapistIdsOf(a)].sort(), room || '']);
  return original.status !== 'cancelled' && key(fields, fields.therapyRoom) === key(original, currentRoomName(original.therapy_room));
};

// Gaps with nothing booked between `from` and `to`.
export const freeWindows = (bookings, from, to) => {
  const gaps = [];
  let cursor = from;
  bookings.forEach(b => {
    if (b.start > cursor && cursor < to) gaps.push({ start: cursor, end: Math.min(b.start, to) });
    cursor = Math.max(cursor, b.end);
  });
  if (cursor < to) gaps.push({ start: cursor, end: to });
  return gaps;
};

// Therapy appointments, and any other booking that has a therapist (IP / OP /
// PNC therapy sessions), need a therapy room.
export const needsTherapyRoom = (fields) => fields.type === 'Therapy' || fields.therapistIds?.length > 0;

// The rooms a booking may take. Others can use only the rooms open to any type.
export const roomsFor = (fields) => (needsTherapyRoom(fields) ? THERAPY_ROOMS : THERAPY_ROOMS.filter(r => r.anyType));

// ── Booking one or several days at once ─────────────────────────────────────
// A "session" is one day of a booking: { date, time, therapistIds,
// therapistNames, therapyRoom }. `base` holds what all days share (patient,
// type, duration, doctor).

export const bookingFor = (base, session) => {
  const booking = { ...base, ...session };
  const allowed = roomsFor(booking).some(r => r.name === booking.therapyRoom);
  return { ...booking, therapyRoom: allowed ? booking.therapyRoom : '' };
};

// The other day of this same booking that overlaps session `index`, as its
// number (1-based), or 0.
const ownOverlap = (base, sessions, index) => {
  const slot = slotOf({ ...base, ...sessions[index] });
  if (!slot) return 0;
  return sessions.findIndex((other, i) => {
    if (i === index || other.date !== sessions[index].date) return false;
    const s = slotOf({ ...base, ...other });
    return !!s && s.start < slot.end && s.end > slot.start;
  }) + 1;
};

// Why session `index` can't be booked, else ''.
export const sessionProblem = (base, sessions, index, appointments, { excludeId, original, now = new Date() } = {}) => {
  const booking = bookingFor(base, sessions[index]);
  const twin = ownOverlap(base, sessions, index);
  if (twin) return `Overlaps day ${twin} of this booking.`;
  if (sameSlot(booking, original)) return '';
  return bookingConflict(booking, appointments, excludeId, now);
};

// Therapy hours. Therapy sessions are offered back to back from the start of the
// day (7:00, 8:00, 9:00 …), as many whole sessions as fit; consultations and
// follow-ups on the hour.
export const DAY_START = 7 * 60;
export const DAY_END = 19 * 60;
const startsEvery = (step, length) => Array.from(
  { length: Math.floor((DAY_END - DAY_START - length) / step) + 1 },
  (_, i) => DAY_START + i * step,
);
export const THERAPY_SLOT_STARTS = startsEvery(SESSION_MINUTES, SESSION_MINUTES);
const HOURLY_STARTS = startsEvery(60, 0);

// The therapy slot a start time falls in, as an index into THERAPY_SLOT_STARTS.
// Times outside therapy hours count towards the first or last slot.
export const therapySlotIndex = (start) => Math.max(0, THERAPY_SLOT_STARTS.filter(s => s <= start).length - 1);

const listOf = (words) => (words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : words[0]);

// A therapy session needs a doctor, a therapist and a therapy room, within
// therapy hours. The message saying what is wrong, else ''. A saved appointment
// whose slot and doctor are left as they were is not held to this.
export const therapyRequirement = (booking, original) => {
  if (!needsTherapyRoom(booking) || booking.status === 'cancelled') return '';
  if (sameSlot(booking, original) && (booking.doctorId || '') === (original.doctorId || '')) return '';
  const missing = [
    !booking.doctorId && 'doctor',
    !booking.therapistIds?.length && 'therapist',
    !booking.therapyRoom && 'therapy room',
  ].filter(Boolean);
  if (missing.length) return `Select ${listOf(missing)} before saving.`;
  const slot = slotOf(booking);
  if (slot && (slot.start < DAY_START || slot.end > DAY_END)) {
    return `Therapy sessions run from ${fmtClock(DAY_START)} to ${fmtClock(DAY_END)}.`;
  }
  return '';
};

export const clockValue = (mins) => `${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`;

// Every start time of the day for session `index`, each with the reason it
// can't be taken ('' when free). Chosen therapists and room must be free; a
// Therapy booking with none chosen also needs at least one of each free.
export const slotOptions = (base, sessions, index, appointments, { therapistIds = [], roomNames = [], excludeId, now = new Date() } = {}) => {
  const session = sessions[index];
  if (!session.date || session.date < localDate(now)) return [];
  const isToday = session.date === localDate(now);
  const bookings = bookingsOf(appointments, now);
  const duration = durationOf(base);
  const therapy = !!session.therapistIds?.length || isTherapyType(base.type);
  const starts = (therapy ? THERAPY_SLOT_STARTS : HOURLY_STARTS).filter(s => s + duration <= DAY_END);
  const options = [];
  for (const start of starts) {
    const time = clockValue(start);
    const trial = sessions.map((s, i) => (i === index ? { ...s, time } : s));
    const booking = bookingFor(base, trial[index]);
    let reason = isToday && start < minutesOfDay(now) ? 'Already past.' : '';
    if (!reason) {
      const twin = ownOverlap(base, trial, index);
      reason = twin ? `Overlaps day ${twin} of this booking.` : bookingConflict(booking, appointments, excludeId, now);
    }
    if (!reason && booking.type === 'Therapy') {
      const taken = overlapping(bookings, start, start + duration, excludeId);
      const busy = new Set(taken.flatMap(therapistIdsOf));
      if (!booking.therapistIds?.length && therapistIds.length && therapistIds.every(id => busy.has(id))) {
        reason = 'All therapists are busy.';
      } else if (!booking.therapyRoom && roomNames.length && roomNames.every(r => taken.some(b => b.therapy_room === r))) {
        reason = 'All therapy rooms are booked.';
      }
    }
    options.push({ time, start, reason });
  }
  return options;
};
