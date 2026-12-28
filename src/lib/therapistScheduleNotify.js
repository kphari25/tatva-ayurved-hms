// Loads therapists with their numbers, and tells them on WhatsApp when a session
// is added, moved or taken off them.
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { sendTemplate, therapistScheduleEnabled } from './whatsapp';
import { therapistContacts, therapistNotices, buildTherapistUpdateTemplate } from './therapistSchedule';

const rows = (snap) => snap.docs.map(d => ({ id: d.id, ...d.data() }));

export const loadTherapistContacts = async () => {
  const [users, hr] = await Promise.all([
    getDocs(query(collection(db, 'users'), where('role', '==', 'therapist'))),
    getDocs(collection(db, 'hr_employees')),
  ]);
  return therapistContacts(rows(users), rows(hr));
};

// Returns a short message about anything that could not be sent, else ''. Never
// throws — saving the appointment must not depend on it.
export const notifyTherapistsOfChange = async ({ before, after, today }) => {
  if (!therapistScheduleEnabled) return '';
  const notices = therapistNotices(before, after, today);
  if (!notices.length) return '';
  const problems = [];
  try {
    const contacts = await loadTherapistContacts();
    for (const { id, kind } of notices) {
      const therapist = contacts.find(t => t.id === id);
      if (!therapist) continue; // no longer a therapist
      if (!therapist.phone) {
        problems.push(`${therapist.name} has no phone number on file, so was not messaged`);
        continue;
      }
      const result = await sendTemplate(therapist.phone, buildTherapistUpdateTemplate(therapist, kind, after, before));
      if (!result.success) problems.push(`${therapist.name} could not be messaged (${result.error})`);
    }
  } catch (error) {
    problems.push(`therapists could not be messaged (${error.message})`);
  }
  return problems.length ? `WhatsApp: ${problems.join('; ')}.` : '';
};
