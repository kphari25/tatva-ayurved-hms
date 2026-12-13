// Every appointment delete goes through here, so who removed it is recorded.
// The log entry and the delete are written in one batch: neither happens
// without the other.
import { collection, doc, getDoc, writeBatch } from 'firebase/firestore';
import { db } from './firebase';
import { getCurrentUser } from './expenses';

export const deleteAppointmentWithLog = async (appointmentId, source) => {
  const ref = doc(db, 'appointments', appointmentId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return; // already deleted by someone else, who is logged

  const apt = snap.data();
  const user = getCurrentUser();
  const batch = writeBatch(db);
  batch.set(doc(collection(db, 'appointment_delete_log')), {
    appointment_id: appointmentId,
    source,
    by_email: user.email || '',
    by_name: user.name || '',
    by_role: user.role || '',
    at: new Date().toISOString(),
    appointment: apt,
  });
  batch.delete(ref);
  await batch.commit();
};
