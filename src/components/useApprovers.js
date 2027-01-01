import { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, runTransaction, where } from 'firebase/firestore';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, db } from '../lib/firebase';
import { withUserCategories } from '../lib/approvers';

const approversRef = () => doc(db, 'settings', 'approvers');

// Listens once the Firebase session is there (it is restored after a reload).
const useSignedInSnapshot = (makeRef, read, enabled = true) => {
  const [value, setValue] = useState(null);
  useEffect(() => {
    if (!enabled) { setValue(null); return undefined; }
    let stop = null;
    const stopAuth = onAuthStateChanged(auth, (user) => {
      stop?.();
      stop = user
        ? onSnapshot(makeRef(), snap => setValue(read(snap)), e => console.error('Approval data:', e.message))
        : null;
    });
    return () => { stopAuth(); stop?.(); };
    // makeRef and read are fixed for each hook below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  return value;
};

// The Approver group, or null until it has loaded.
export const useApprovers = (enabled = true) =>
  useSignedInSnapshot(approversRef, snap => snap.data() || {}, enabled);

// How many purchase requests are waiting.
export const usePendingPurchaseCount = (enabled) => useSignedInSnapshot(
  () => query(collection(db, 'purchase_requests'), where('status', '==', 'pending_approval')),
  snap => snap.size,
  enabled,
) || 0;

export const setUserApprovals = (userId, categories) => runTransaction(db, async (tx) => {
  const snap = await tx.get(approversRef());
  tx.set(approversRef(), withUserCategories(snap.data(), userId, categories, new Date().toISOString()));
});
