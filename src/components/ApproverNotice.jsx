import React, { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { doc, getDoc, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { APPROVER_CATEGORIES, isApproverFor, seenNow, unseenCategories } from '../lib/approvers';

// Shown to an approver when they log in: what they have newly been made
// approver for, and how many requests are waiting. Mount with key={userId}.
const ApproverNotice = ({ userId, approvers, pending, onReview }) => {
  const [seen, setSeen] = useState(null); // null until the user record has loaded
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    getDoc(doc(db, 'users', userId))
      .then(snap => setSeen(snap.data()?.approver_seen || {}))
      .catch(e => console.error('Approval notice:', e.message));
  }, [userId]);

  if (!approvers || !seen) return null;
  const added = unseenCategories(approvers, userId, seen);
  const waiting = !dismissed && isApproverFor(approvers, userId, 'medicine') ? pending : 0;
  if (added.length === 0 && waiting === 0) return null;

  const close = () => {
    const now = seenNow(approvers, userId);
    setSeen(now);
    setDismissed(true);
    updateDoc(doc(db, 'users', userId), { approver_seen: now })
      .catch(e => console.error('Could not mark the notice as seen:', e.message));
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-[90] flex items-center justify-center p-4">
      <div role="alertdialog" aria-modal="true" aria-label="Approvals" className="bg-white text-gray-900 rounded-xl shadow-2xl max-w-md w-full p-6">
        <div className="flex items-center gap-2 mb-3">
          <Bell className="w-6 h-6 text-teal-600" />
          <h2 className="text-xl font-bold">Approvals</h2>
        </div>
        {added.map(c => (
          <p key={c} className="mb-2">
            You have been added as an approver for <strong>{APPROVER_CATEGORIES[c].label}</strong>.{' '}
            <span className="text-gray-600 text-sm">{APPROVER_CATEGORIES[c].about}.</span>
          </p>
        ))}
        {waiting > 0 && (
          <p className="mb-2"><strong>{waiting}</strong> purchase request{waiting === 1 ? ' is' : 's are'} waiting for your approval.</p>
        )}
        <div className="flex justify-end gap-3 mt-4">
          <button type="button" onClick={close} className="px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50">OK</button>
          {waiting > 0 && (
            <button type="button" onClick={() => { close(); onReview(); }} className="px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700">Review requests</button>
          )}
        </div>
      </div>
    </div>
  );
};

export default ApproverNotice;
