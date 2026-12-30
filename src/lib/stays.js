// IP room stays by date: who holds which room, from when to when. An IP booking
// is one appointment with `date` (from) and `end_date` (to, the checkout day).
// The checkout day is free for the next patient.
import { addDaysToDateString, formatDateOnly } from './formatDate.js';

const dayNumber = (date) => {
  const [y, m, d] = String(date).split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
};

// Length of a stay in days; a same-day stay counts as one. 0 until both dates are set.
export const stayDays = (from, to) => (from && to && to >= from ? Math.max(1, dayNumber(to) - dayNumber(from)) : 0);

// The first date the room is free again.
const freeFrom = (from, to) => (to && to > from ? to : addDaysToDateString(from, 1));

const FOREVER = '9999-12-31';

// Stays overlap when each starts before the other frees the room.
export const overlaps = (stay, from, to) => stay.from < freeFrom(from, to) && from < stay.until;

const fullName = (p) => `${p?.first_name || ''} ${p?.last_name || ''}`.trim();

// Every admitted and booked stay. `caseSheets` is { patientId: sheet }.
export const buildStays = ({ patients, caseSheets, appointments, today }) => {
  const byId = new Map(patients.map(p => [p.id, p]));
  const isAdmitted = (p) => p?.patient_type === 'IP' && p.admission_status !== 'pending_admission' && p.admission_status !== 'discharged';

  const admitted = patients.filter(isAdmitted).flatMap(p => {
    const sheet = caseSheets[p.id] || {};
    const from = String(p.admission_date || p.created_at || '').slice(0, 10);
    if (!from) return [];
    const days = p.expected_stay_days != null && p.expected_stay_days !== '' ? Number(p.expected_stay_days) : null;
    const to = days === null ? '' : addDaysToDateString(from, days);
    // Still here past the expected date holds the room through today; with no
    // checkout date at all, nobody can say when it frees up.
    const tomorrow = addDaysToDateString(today, 1);
    const until = !to ? FOREVER : (to > today ? to : tomorrow);
    return [{
      id: `admitted-${p.id}`, kind: 'admitted', patientId: p.id, name: fullName(p) || 'Unnamed patient',
      roomNumber: sheet.room_number || '', roomType: sheet.room_type || '', from, to, until,
    }];
  });

  const booked = appointments.flatMap(a => {
    if (a.type !== 'IP' || a.status === 'cancelled' || !a.date) return [];
    const p = byId.get(a.patient_id);
    if (p?.admission_status === 'discharged') return [];
    // The booking an admitted patient arrived on is already their admitted stay.
    if (isAdmitted(p) && a.date <= today) return [];
    const to = a.end_date || '';
    return [{
      id: a.id, kind: 'booked', appointmentId: a.id, patientId: a.patient_id || '', name: fullName(p) || a.patient || 'Unnamed patient',
      roomNumber: a.room_number || '', roomType: a.room_type || '', from: a.date, to, until: freeFrom(a.date, to),
      createdAt: a.createdAt || '',
    }];
  });

  return [...admitted, ...booked];
};

const sameName = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();

const rangeText = (stay) => {
  const short = (d) => formatDateOnly(d, { day: 'numeric', month: 'short' });
  if (!stay.to) return `from ${short(stay.from)}, ${stay.kind === 'admitted' ? 'no checkout date set' : 'no end date'}`;
  return `${short(stay.from)} – ${short(stay.to)}`;
};

// Room numbers already taken at any time between `from` and `to`.
export const takenRooms = (stays, from, to, { patientId, appointmentId } = {}) => new Set(stays
  .filter(s => s.roomNumber && s.id !== appointmentId && !(patientId && s.patientId === patientId) && overlaps(s, from, to))
  .map(s => s.roomNumber));

// Why this IP stay can't be booked, else ''.
export const stayProblem = ({ from, to, roomNumber, patientId, patientName, appointmentId, original }, stays) => {
  if (!from || !to) return 'Choose the From date and To date of the stay.';
  if (to < from) return 'To date is before From date.';
  // An edit that leaves the dates and room alone is not held to newer clashes.
  if (original && original.date === from && (original.end_date || original.date) === to && (original.room_number || '') === (roomNumber || '')) return '';
  const others = stays.filter(s => s.id !== appointmentId && overlaps(s, from, to));
  const own = others.find(s => s.kind === 'booked' && (patientId ? s.patientId === patientId : sameName(s.name, patientName)));
  if (own) return `${own.name} already has an IP booking ${rangeText(own)}.`;
  const clash = roomNumber && others.find(s => s.roomNumber === roomNumber && !(patientId && s.patientId === patientId));
  if (clash) return `Room ${roomNumber} is taken by ${clash.name} (${rangeText(clash)}).`;
  return '';
};

// The booking a patient being admitted on `today` is arriving for: the earliest
// one not yet over, else the one made most recently.
export const arrivalBooking = (appointments, today) => {
  const live = appointments.filter(a => a.status !== 'cancelled' && a.date);
  const upcoming = live.filter(a => (a.end_date || a.date) >= today).sort((a, b) => a.date.localeCompare(b.date));
  return upcoming[0] || live.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0] || null;
};

// Expected stay in days for someone admitted on `admissionDate` against a
// booking: up to its To date, or its full length if they arrive after that.
// null when the booking has no To date.
export const expectedStayDays = (booking, admissionDate) => {
  if (!booking?.end_date) return null;
  return booking.end_date > admissionDate ? stayDays(admissionDate, booking.end_date) : stayDays(booking.date, booking.end_date);
};

