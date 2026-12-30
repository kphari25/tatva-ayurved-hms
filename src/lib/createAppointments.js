import { collection, doc, writeBatch } from 'firebase/firestore';
import { db } from './firebase';

// Saves all days of a booking together, so a failure never leaves half of them
// booked. Days booked together share a `series_id`; pass `seriesId` to add days
// to an existing booking. Returns the new doc refs.
export const createAppointments = async (payloads, seriesId) => {
  const batch = writeBatch(db);
  const refs = payloads.map(() => doc(collection(db, 'appointments')));
  const id = seriesId || (payloads.length > 1 ? refs[0].id : '');
  const series = id ? { series_id: id } : {};
  refs.forEach((ref, i) => batch.set(ref, { ...payloads[i], ...series }));
  await batch.commit();
  return refs;
};
