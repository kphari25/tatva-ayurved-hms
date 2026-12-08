import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { db } from './firebase';

// One date's appointments, kept live, plus a clock that ticks every 30 s so
// "free now / busy now" stays current. `loaded` is false until that date's data
// has arrived, so nothing is shown as free before it is known to be.
export const useDayAppointments = (date) => {
  const [data, setData] = useState({ date: '', appointments: [] });
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!date) return undefined;
    return onSnapshot(
      query(collection(db, 'appointments'), where('date', '==', date)),
      (snap) => setData({ date, appointments: snap.docs.map(d => ({ id: d.id, ...d.data() })) }),
      (err) => console.error('Error loading appointments for availability:', err)
    );
  }, [date]);

  const loaded = !!date && data.date === date;
  return { appointments: loaded ? data.appointments : [], loaded, now };
};
