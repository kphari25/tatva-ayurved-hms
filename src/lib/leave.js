// Leave / PTO records (hr_leaves), shared by the Leave tab, HR & Payroll and the
// booking forms.
import { useEffect, useState } from 'react';
import { addDoc, collection, doc, getDocs, onSnapshot, query, updateDoc, where } from 'firebase/firestore';
import { db } from './firebase';
import { localDate } from './therapyAvailability';
import { affectedAppointments, buildPeople, leaveWarnings } from './leaveRules';

export const LEAVE_TYPES = ['Casual Leave', 'Sick Leave', 'Earned Leave', 'Maternity Leave', 'Paternity Leave', 'Compensatory Off', 'Loss of Pay'];

const rows = (snap) => snap.docs.map(d => ({ id: d.id, ...d.data() }));

export const loadPeople = async () => {
  const [hr, users] = await Promise.all([getDocs(collection(db, 'hr_employees')), getDocs(collection(db, 'users'))]);
  return buildPeople(rows(hr), rows(users));
};

export const saveLeaveRecord = async (form, existingId) => {
  const data = { ...form, updatedAt: new Date().toISOString() };
  delete data.id;
  if (existingId) {
    await updateDoc(doc(db, 'hr_leaves', existingId), data);
    return { ...data, id: existingId };
  }
  data.createdAt = data.updatedAt;
  const ref = await addDoc(collection(db, 'hr_leaves'), data);
  return { ...data, id: ref.id };
};

// The upcoming appointments a leave record clashes with.
export const appointmentsToReschedule = async (leave, people) => {
  const today = localDate();
  const from = leave.fromDate > today ? leave.fromDate : today;
  if (from > leave.toDate) return [];
  const snap = await getDocs(query(collection(db, 'appointments'), where('date', '>=', from), where('date', '<=', leave.toDate)));
  return affectedAppointments(leave, rows(snap), people, today);
};

// Live leave records and staff list. `loaded` turns true once both have arrived,
// or failed (`failed` is then set), so a form is never stuck waiting.
export const useLeaveData = () => {
  const [leaves, setLeaves] = useState(null);
  const [people, setPeople] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => onSnapshot(
    collection(db, 'hr_leaves'),
    (snap) => setLeaves(rows(snap)),
    (err) => { console.error('Error loading leave records:', err); setFailed(true); },
  ), []);

  useEffect(() => {
    loadPeople().then(setPeople).catch(err => { console.error('Error loading staff list:', err); setFailed(true); });
  }, []);

  return { leaves: leaves || [], people: people || [], loaded: failed || (!!leaves && !!people), failed };
};

// For booking forms. `warningsFor` takes bookings ({ date, doctorId, doctorName,
// therapistIds, therapistNames }); `confirmBooking` asks before saving one that
// falls on someone's leave.
export const useLeaveCheck = () => {
  const { leaves, people, loaded, failed } = useLeaveData();
  const warningsFor = (bookings) => leaveWarnings(bookings, leaves, people);
  const confirmBooking = (bookings) => {
    if (!loaded || failed) {
      return window.confirm(`${failed ? 'Leave records could not be loaded' : 'Leave records are still loading'}, so PTO was not checked. Book anyway?`);
    }
    const warnings = warningsFor(bookings);
    return !warnings.length || window.confirm(`${warnings.join('\n')}\n\nBook anyway?`);
  };
  return { warningsFor, confirmBooking };
};
