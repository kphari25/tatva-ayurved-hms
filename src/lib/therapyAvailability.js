// Who (therapist) and what (therapy room) is taken at a given time. Used by the
// booking forms, so the same person or room can't be booked twice, and by Room
// Management. Times are minutes after midnight on the appointment's date.
import { durationOf, toMinutes, fmtClock } from './appointmentDuration.js';
import { actualTimes } from './sessionTimes.js';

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
    return span ? [{ ...a, ...span }] : [];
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

// An error message if the chosen therapists or therapy room are already booked
// for the form's slot, else ''.
export const bookingConflict = (fields, appointments, excludeId, now = new Date()) => {
  const slot = slotOf(fields);
  if (!slot || fields.status === 'cancelled') return '';
  const clashes = overlapping(bookingsOf(appointments, now), slot.start, slot.end, excludeId);
  const messages = [];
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
  return original.status !== 'cancelled' && key(fields, fields.therapyRoom) === key(original, original.therapy_room);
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

// A therapy room is offered for Therapy appointments, and for any other booking
// that has a therapist (IP / OP / PNC therapy sessions).
export const needsTherapyRoom = (fields) => fields.type === 'Therapy' || fields.therapistIds?.length > 0;
