import { collection, doc, writeBatch } from 'firebase/firestore';
import { db } from './firebase';

// Saves all days of a booking together, so a failure never leaves half of them
// booked. Days booked together share a `series_id`. Returns the new doc refs.
export const createAppointments = async (payloads) => {
  const batch = writeBatch(db);
  const refs = payloads.map(() => doc(collection(db, 'appointments')));
  const series = payloads.length > 1 ? { series_id: refs[0].id } : {};
  refs.forEach((ref, i) => batch.set(ref, { ...payloads[i], ...series }));
  await batch.commit();
  return refs;
};
