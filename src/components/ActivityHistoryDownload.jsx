import React, { useState } from 'react';
import { Download, FileText, FileSpreadsheet } from 'lucide-react';
import { downloadActivityHistory } from '../lib/activityHistoryExport';

// "Download the date-wise history" bar shown on the log tabs. `beforeDownload`
// saves anything still waiting to autosave; it resolves false if that failed.
const ActivityHistoryDownload = ({ patient, beforeDownload }) => {
  const [busy, setBusy] = useState(null); // 'pdf' | 'excel'

  const download = async (format) => {
    try {
      setBusy(format);
      if (beforeDownload && !(await beforeDownload())
        && !window.confirm('Your latest changes could not be saved, so the download may not include them.\n\nDownload anyway?')) return;
      if (!(await downloadActivityHistory(patient, format))) alert('There are no log entries to download yet.');
    } catch (e) {
      console.error('Error downloading activity history:', e);
      alert('Download failed: ' + e.message);
    } finally {
      setBusy(null);
    }
  };

  const button = (format, label, Icon) => (
    <button
      type="button"
      onClick={() => download(format)}
      disabled={!!busy}
      className="flex items-center gap-1.5 px-3 py-1.5 border border-teal-300 bg-white text-teal-700 rounded-lg text-sm font-medium hover:bg-teal-100 disabled:opacity-60"
    >
      <Icon className="w-4 h-4" /> {busy === format ? 'Preparing…' : label}
    </button>
  );

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 bg-teal-50 border border-teal-200 rounded-xl px-4 py-3">
      <div className="text-sm text-teal-900">
        <p className="font-semibold flex items-center gap-1.5"><Download className="w-4 h-4" /> Activity history</p>
        <p className="text-teal-700 text-xs">OP visits, IP daily logs and follow-ups together, date-wise.</p>
      </div>
      <div className="flex gap-2">
        {button('pdf', 'PDF', FileText)}
        {button('excel', 'Excel', FileSpreadsheet)}
      </div>
    </div>
  );
};

export default ActivityHistoryDownload;
