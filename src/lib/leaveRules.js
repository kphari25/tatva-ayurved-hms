// Who is on leave, and which appointments that affects. Pure (plain rows in,
// plain results out) — the Firestore side is in leave.js.
//
// A person can exist as an HR employee (hr_employees), as a login (users), or
// both, and an appointment may carry either id or only a name. So each person
// keeps every id they have, and a name is used when no id matches.
import { normalizeDocName } from './doctorList.js';

const nameKey = (s) => normalizeDocName(s).replace(/\./g, ' ').replace(/\s+/g, ' ').trim();

const hrName = (e) => `${e.first_name || ''} ${e.last_name || ''}`.trim() || e.name || '';

// Everyone leave can be recorded for, one entry per name. `id` is the HR record's
// id where there is one (HR & Payroll counts leave balances by it).
export const buildPeople = (hrRows, userRows) => {
  const byName = new Map();
  const add = (row, name, role) => {
    const key = nameKey(name);
    if (!key) return;
    const active = row.isActive !== false;
    const person = byName.get(key);
    if (person) {
      person.ids.push(row.id);
      person.active = person.active || active;
    } else {
      byName.set(key, { id: row.id, ids: [row.id], name: name.trim(), role: role || '', active });
    }
  };
  hrRows.forEach(e => add(e, hrName(e), e.role || e.designation || e.department));
  userRows.forEach(u => add(u, u.name || '', u.role));
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
};

// The person an id or name refers to. A shorter name ("Satheesh" for "Satheesh
// Kumar") counts only on whole words and only when exactly one person fits.
export const findPerson = (people, { id, name }) => {
  if (id) {
    const byId = people.find(p => p.ids.includes(id));
    if (byId) return byId;
  }
  const target = nameKey(name);
  if (!target) return null;
  const exact = people.find(p => nameKey(p.name) === target);
  if (exact) return exact;
  const partial = people.filter(p => {
    const n = nameKey(p.name);
    return n.startsWith(`${target} `) || target.startsWith(`${n} `);
  });
  return partial.length === 1 ? partial[0] : null;
};

// The person a leave record belongs to. Older records hold only `employeeId`.
export const personOfLeave = (people, leave) =>
  findPerson(people, { id: leave.employeeId, name: leave.employeeName });

export const counts = (leave) => leave.status !== 'rejected';

const covers = (leave, date) => !!date && leave.fromDate <= date && date <= (leave.toDate || leave.fromDate);

// The doctor and therapists named on a booking.
const staffOf = (booking) => {
  const ids = booking.therapistIds?.length ? booking.therapistIds : [booking.therapistId].filter(Boolean);
  const names = booking.therapistNames?.length ? booking.therapistNames : [booking.therapistName].filter(Boolean);
  const staff = ids.map((id, i) => ({ id, name: names[i] }));
  const doctor = { id: booking.doctorId || booking.doctor_id, name: booking.doctorName || booking.doctor_name };
  if (doctor.id || doctor.name) staff.unshift(doctor);
  return staff;
};

const dayText = (date) => new Date(`${date}T00:00:00`)
  .toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export const periodText = ({ fromDate, toDate }) =>
  (!toDate || toDate === fromDate ? dayText(fromDate) : `${dayText(fromDate)} to ${dayText(toDate)}`);

// One message for each person on leave on a day they are being booked for.
export const leaveWarnings = (bookings, leaves, people) => {
  const messages = new Set();
  bookings.filter(b => b.status !== 'cancelled').forEach(booking => {
    staffOf(booking).forEach(staff => {
      const person = findPerson(people, staff);
      if (!person) return;
      leaves
        .filter(l => counts(l) && covers(l, booking.date) && personOfLeave(people, l) === person)
        .forEach(l => messages.add(l.status === 'pending'
          ? `${person.name} has requested PTO (${periodText(l)}), not yet approved.`
          : `${person.name} is on PTO (${periodText(l)}).`));
    });
  });
  return [...messages];
};

const DONE = ['cancelled', 'completed'];

// Appointments from today onwards that fall within a leave and name that person.
export const affectedAppointments = (leave, appointments, people, today) => {
  const person = counts(leave) ? personOfLeave(people, leave) : null;
  if (!person) return [];
  return appointments
    .filter(a => a.date >= today && covers(leave, a.date) && !DONE.includes(a.status)
      && staffOf(a).some(s => findPerson(people, s) === person))
    .sort((a, b) => `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`));
};
