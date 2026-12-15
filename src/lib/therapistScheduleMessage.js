// The day's therapy schedule as one WhatsApp message for the therapists' group:
// a heading per therapist with their sessions in time order. *Asterisks* make
// the headings bold in WhatsApp.
import { durationOf, toMinutes, fmtClock } from './appointmentDuration.js';
import { therapistIdsOf } from './therapyAvailability.js';

const dayLabel = (date) => new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
});

// Sessions that are still on (not cancelled) and have a therapist, grouped by therapist.
export const sessionsByTherapist = (appointments, therapists = []) => {
  const people = new Map(therapists.map(t => [t.id, { id: t.id, name: t.name, sessions: [] }]));
  appointments.forEach(a => {
    if (a.status === 'cancelled') return;
    const ids = therapistIdsOf(a);
    ids.forEach((id, i) => {
      if (!people.has(id)) {
        // A therapist since removed from User Management still has the day's bookings.
        const name = a.therapistNames?.[i] || a.therapistName || 'Therapist';
        people.set(id, { id, name, sessions: [] });
      }
      people.get(id).sessions.push(a);
    });
  });
  const timeOf = (a) => toMinutes(a.time) ?? Infinity;
  people.forEach(p => p.sessions.sort((a, b) => timeOf(a) - timeOf(b)));
  return [...people.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
};

const sessionLine = (a) => {
  const start = toMinutes(a.time);
  const when = start === null ? 'Time not set' : `${fmtClock(start)} – ${fmtClock(start + durationOf(a))}`;
  const what = [a.type, a.therapy_room].filter(Boolean).join(', ');
  return `• ${when}: ${a.patient || 'Patient'}${what ? ` (${what})` : ''}`;
};

export const buildTherapistScheduleMessage = ({ date, appointments, therapists }) => {
  const people = sessionsByTherapist(appointments, therapists);
  const busy = people.filter(p => p.sessions.length > 0);
  const free = people.filter(p => p.sessions.length === 0);
  if (busy.length === 0) return `*Therapy schedule – ${dayLabel(date)}*\n\nNo therapy sessions are booked.`;

  return [
    `*Therapy schedule – ${dayLabel(date)}*`,
    ...busy.map(p => `\n*${p.name}* (${p.sessions.length} session${p.sessions.length === 1 ? '' : 's'})\n${p.sessions.map(sessionLine).join('\n')}`),
    ...(free.length ? [`\nNo sessions: ${free.map(p => p.name).join(', ')}`] : []),
  ].join('\n');
};
