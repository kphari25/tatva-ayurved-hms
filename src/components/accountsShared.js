// Small helpers shared by the Accounts tabs.
import { useEffect, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { formatRupees } from '../lib/payments';

export const rupees = (n) => (n < 0 ? `−${formatRupees(-n)}` : formatRupees(n));

export const inputCls = 'px-3 py-2 border border-gray-300 rounded-lg text-gray-900 bg-white';

// Live copies of whole collections: { name: [docs] }, or null until every one
// has arrived, so a half-loaded total is never shown.
export const useLiveCollections = (names) => {
  const [data, setData] = useState({});
  const [error, setError] = useState('');
  const key = names.join(',');
  useEffect(() => {
    const unsubs = key.split(',').map(name => onSnapshot(
      collection(db, name),
      (snap) => setData(prev => ({ ...prev, [name]: snap.docs.map(d => ({ ...d.data(), id: d.id })) })),
      (e) => setError(`Could not load the accounts: ${e.message}`),
    ));
    return () => unsubs.forEach(u => u());
  }, [key]);
  return { data: key.split(',').every(name => data[name]) ? data : null, error };
};
