import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from './firebase';

// Every dated log entry of a patient, read fresh from the database, so OP and
// IP entries both show whichever case sheet a window is opened from.
export const loadPatientLog = async (patientId) => {
  const logOf = async (name) => {
    const snap = await getDocs(query(collection(db, name), where('patient_id', '==', patientId)));
    return snap.docs.map(d => d.data());
  };
  const [opVisits, ipDaily, ipSheet, opSheet] = await Promise.all([
    logOf('op_visit_notes'),
    logOf('daily_progress'),
    getDoc(doc(db, 'ip_case_sheets', patientId)),
    getDoc(doc(db, 'op_case_sheets', patientId)),
  ]);
  return { opVisits, ipDaily, followUps: [...(ipSheet.data()?.follow_ups || []), ...(opSheet.data()?.follow_ups || [])] };
};
