import React, { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { buildMedicineDays, buildMedicinesUsedHTML } from '../lib/medicinesUsed';
import { loadPatientLog } from '../lib/patientLog';

// Opens the date-wise list of medicines in a new window.
// `beforeOpen` saves anything still waiting to autosave; it resolves false if
// that failed.
const MedicinesUsedButton = ({ patient, beforeOpen }) => {
  const [busy, setBusy] = useState(false);

  const open = async () => {
    // Opened straight away: after an await the browser would block the popup.
    const win = window.open('', '_blank', 'width=800,height=700');
    if (!win) { alert('Please allow pop-ups for this site to view the medicines.'); return; }
    win.document.write('<p style="font-family:Arial,sans-serif">Loading medicines…</p>');
    try {
      setBusy(true);
      const saved = beforeOpen ? await beforeOpen() : true;
      const days = buildMedicineDays(await loadPatientLog(patient?.id || patient?.firebaseId));
      if (win.closed) return;
      win.document.open();
      win.document.write(buildMedicinesUsedHTML(patient, days));
      win.document.close();
      win.focus();
      if (!saved) win.alert('Your latest changes could not be saved, so they may be missing here.');
    } catch (e) {
      console.error('Error loading medicines:', e);
      win.close();
      alert('Could not load the medicines: ' + e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={open}
      disabled={busy}
      className="flex items-center gap-1.5 px-3 py-1.5 border border-teal-300 bg-teal-50 text-teal-700 rounded-lg text-sm font-medium hover:bg-teal-100 disabled:opacity-60"
    >
      <ExternalLink className="w-4 h-4" /> View Medicines
    </button>
  );
};

export default MedicinesUsedButton;
