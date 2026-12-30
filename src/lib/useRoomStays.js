import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { buildStays } from './stays';
import { todayLocalDateStr } from './formatDate';

const rows = (snap) => snap.docs.map(d => ({ id: d.id, ...d.data() }));

// Live room stays. `loaded` is false until all three sources have arrived, so
// no room is shown as free before it is known to be.
export const useRoomStays = (enabled = true) => {
  const [patients, setPatients] = useState(null);
  const [sheets, setSheets] = useState(null);
  const [appointments, setAppointments] = useState(null);

  useEffect(() => {
    if (!enabled) return undefined;
    const failed = (err) => console.error('Error loading room stays:', err);
    const stops = [
      onSnapshot(collection(db, 'patients'), (s) => setPatients(rows(s)), failed),
      onSnapshot(collection(db, 'ip_case_sheets'), (s) => setSheets(Object.fromEntries(s.docs.map(d => [d.id, d.data()]))), failed),
      onSnapshot(query(collection(db, 'appointments'), where('type', '==', 'IP')), (s) => setAppointments(rows(s)), failed),
    ];
    return () => stops.forEach(stop => stop());
  }, [enabled]);

  const loaded = !!(patients && sheets && appointments);
  const today = todayLocalDateStr();
  const stays = useMemo(
    () => (loaded ? buildStays({ patients, caseSheets: sheets, appointments, today }) : []),
    [loaded, patients, sheets, appointments, today]
  );
  return { stays, loaded };
};
