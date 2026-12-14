import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { buildTreatmentDays, buildTreatmentHistoryHTML } from '../lib/treatmentHistory';

// Read fresh from the database, so OP and IP entries both show whichever case
// sheet the window is opened from.
const loadEntries = async (patientId) => {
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

// Opens the date-wise treatment list in a new window. `beforeOpen` saves
// anything still waiting to autosave; it resolves false if that failed.
const TreatmentHistoryButton = ({ patient, beforeOpen }) => {
  const [busy, setBusy] = useState(false);

  const open = async () => {
    // Opened straight away: after an await the browser would block the popup.
    const win = window.open('', '_blank', 'width=800,height=700');
    if (!win) { alert('Please allow pop-ups for this site to view the treatments.'); return; }
    win.document.write('<p style="font-family:Arial,sans-serif">Loading treatments…</p>');
    try {
      setBusy(true);
      const saved = beforeOpen ? await beforeOpen() : true;
      const days = buildTreatmentDays(await loadEntries(patient?.id || patient?.firebaseId));
      if (win.closed) return;
      win.document.open();
      win.document.write(buildTreatmentHistoryHTML(patient, days));
      win.document.close();
      win.focus();
      if (!saved) win.alert('Your latest changes could not be saved, so they may be missing here.');
    } catch (e) {
      console.error('Error loading treatments:', e);
      win.close();
      alert('Could not load the treatments: ' + e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex justify-end">
      <button
        type="button"
        onClick={open}
        disabled={busy}
        className="flex items-center gap-1.5 px-3 py-1.5 border border-teal-300 bg-teal-50 text-teal-700 rounded-lg text-sm font-medium hover:bg-teal-100 disabled:opacity-60"
      >
        <ExternalLink className="w-4 h-4" /> View Treatments
      </button>
    </div>
  );
};

export default TreatmentHistoryButton;
