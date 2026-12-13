import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { db } from '../lib/firebase';

const fmtWhen = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtDay = (date) => (date ? new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

// Admin-only list of deleted appointments: who removed each one, and when.
const AppointmentDeletionLog = () => {
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const snap = await getDocs(query(collection(db, 'appointment_delete_log'), orderBy('at', 'desc'), limit(500)));
      setEntries(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (e) {
      setError('Failed to load the deletion log: ' + e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const term = search.trim().toLowerCase();
  const visible = entries.filter(e =>
    !term || `${e.by_name} ${e.by_email} ${e.appointment?.patient}`.toLowerCase().includes(term)
  );

  return (
    <div className="bg-white rounded-xl shadow-md p-6 text-gray-900">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search patient or user"
          aria-label="Search patient or user"
          className="px-3 py-2 border border-gray-300 rounded-lg"
        />
        <button onClick={load} className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 flex items-center gap-2">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
        <div className="ml-auto text-xs text-gray-500">Latest 500 deletions · only admins can see this log</div>
      </div>

      {error && <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">{error}</div>}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-gray-600 border-b">
              {['Deleted on', 'Deleted by', 'Patient', 'Appointment', 'Type', 'Deleted from'].map(h => (
                <th key={h} className="py-2 pr-3">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map(e => (
              <tr key={e.id} className="border-b last:border-0 align-top">
                <td className="py-2 pr-3 whitespace-nowrap">{fmtWhen(e.at)}</td>
                <td className="py-2 pr-3">
                  <div className="font-medium">{e.by_name || e.by_email || '—'}</div>
                  {e.by_name && <div className="text-xs text-gray-500">{e.by_email}</div>}
                </td>
                <td className="py-2 pr-3">{e.appointment?.patient || '—'}</td>
                <td className="py-2 pr-3 whitespace-nowrap">{fmtDay(e.appointment?.date)} {e.appointment?.time}</td>
                <td className="py-2 pr-3">{e.appointment?.type || '—'}</td>
                <td className="py-2 pr-3">{e.source}</td>
              </tr>
            ))}
            {!loading && !error && visible.length === 0 && (
              <tr><td colSpan={6} className="py-8 text-center text-gray-500">No deletions recorded</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default AppointmentDeletionLog;
