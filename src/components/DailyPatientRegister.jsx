import React, { useState, useEffect, useMemo } from 'react';
import { ChevronLeft, ChevronRight, Calendar, Search, Download, Printer } from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import * as XLSX from 'xlsx';
import { db } from '../lib/firebase';
import { loadDoctorsList } from '../lib/doctors';
import { buildContext, classifyPatients, summarize } from '../lib/patientReport';

const pad2 = (n) => String(n).padStart(2, '0');
const toDateStr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const longDate = (s) => new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const timeOf = (v) => {
  const d = v ? new Date(v) : null;
  return d && !isNaN(d) ? d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }) : '';
};

// Day register: every patient (IP and OP) seen on one chosen date — new
// registrations, returning check-ins and admissions — one row per patient.
const DailyPatientRegister = () => {
  const [date, setDate] = useState(toDateStr(new Date()));
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');

  useEffect(() => {
    (async () => {
      try {
        const [pS, aS, oS, iS, sS, doctors] = await Promise.all([
          getDocs(collection(db, 'patients')),
          getDocs(collection(db, 'appointments')),
          getDocs(collection(db, 'op_case_sheets')),
          getDocs(collection(db, 'ip_case_sheets')),
          getDocs(collection(db, 'discharge_summaries')),
          loadDoctorsList().catch(() => []),
        ]);
        const list = (s) => s.docs.map(d => ({ id: d.id, ...d.data() }));
        const patients = list(pS);
        const appointments = list(aS);
        setData({
          patients,
          appointments,
          ctx: buildContext({ appointments, opSheets: list(oS), ipSheets: list(iS), summaries: list(sS), doctors }),
        });
      } catch (e) {
        console.error('Error loading register:', e);
        alert('Failed to load the register: ' + e.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const rows = useMemo(() => {
    if (!data) return [];
    const start = new Date(`${date}T00:00:00`);
    const end = new Date(`${date}T23:59:59`);
    const byId = Object.fromEntries(data.patients.map(p => [p.id, p]));
    // Earliest check-in time of the day per patient, when an appointment recorded one.
    const checkIn = {};
    data.appointments.forEach(a => {
      const t = a.status === 'checked_in' && a.checked_in_at ? new Date(a.checked_in_at) : null;
      if (!t || isNaN(t) || t < start || t > end || !a.patient_id) return;
      if (!checkIn[a.patient_id] || t < checkIn[a.patient_id]) checkIn[a.patient_id] = t;
    });
    return classifyPatients(data.patients, data.ctx, start, end)
      .map(r => ({ ...r, age: byId[r.id]?.age || '', gender: byId[r.id]?.gender || '', time: checkIn[r.id] ? timeOf(checkIn[r.id]) : '' }))
      .sort((a, b) => (a.time || '99').localeCompare(b.time || '99') || a.name.localeCompare(b.name));
  }, [data, date]);

  const counts = useMemo(() => summarize(rows), [rows]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter(r =>
      (typeFilter === 'all' || r.type === typeFilter) &&
      (!s || [r.name, r.mrd, r.ip, r.phone, r.doctor].some(v => String(v || '').toLowerCase().includes(s))));
  }, [rows, q, typeFilter]);

  const shift = (days) => {
    const d = new Date(`${date}T00:00:00`);
    d.setDate(d.getDate() + days);
    setDate(toDateStr(d));
  };

  const exportXlsx = () => {
    const ws = XLSX.utils.json_to_sheet(shown.map((r, i) => ({
      'Sr No': i + 1, Patient: r.name, MRD: r.mrd, 'IP No': r.ip, 'Age / Gender': [r.age, r.gender].filter(Boolean).join(' / '),
      Phone: r.phone, Type: r.type, 'New / Return': r.kind, Doctor: r.doctor, 'Check-in': r.time,
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Register');
    XLSX.writeFile(wb, `Patient_Register_${date}.xlsx`);
  };

  const openPatient = (id) => window.dispatchEvent(new CustomEvent('viewPatient', { detail: id }));

  const Stat = ({ label, value, tone }) => (
    <div className={`rounded-lg px-4 py-2 ${tone}`}><div className="text-xl font-bold">{value}</div><div className="text-xs">{label}</div></div>
  );

  return (
    <div className="space-y-4">
      <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-4 flex flex-wrap items-center gap-3 print:hidden">
        <button onClick={() => shift(-1)} className="p-2 rounded-lg hover:bg-gray-100" title="Previous day"><ChevronLeft className="w-5 h-5" /></button>
        <div className="flex items-center gap-2">
          <Calendar className="w-5 h-5 text-teal-600" />
          <input type="date" value={date} onChange={e => e.target.value && setDate(e.target.value)} className="border border-gray-300 rounded-lg px-3 py-1.5 text-sm" />
        </div>
        <button onClick={() => shift(1)} className="p-2 rounded-lg hover:bg-gray-100" title="Next day"><ChevronRight className="w-5 h-5" /></button>
        <button onClick={() => setDate(toDateStr(new Date()))} className="px-3 py-1.5 text-sm border border-gray-300 rounded-lg hover:bg-gray-50">Today</button>
        <div className="relative ml-auto">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, MRD, phone…" className="pl-9 pr-3 py-1.5 text-sm border border-gray-300 rounded-lg w-60" />
        </div>
        <button onClick={exportXlsx} className="flex items-center gap-2 px-3 py-1.5 bg-teal-600 text-white rounded-lg text-sm hover:bg-teal-700"><Download className="w-4 h-4" />Export</button>
        <button onClick={() => window.print()} className="flex items-center gap-2 px-3 py-1.5 border border-gray-300 rounded-lg text-sm hover:bg-gray-50"><Printer className="w-4 h-4" />Print</button>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100">
        <div className="px-6 py-4 border-b border-gray-100">
          <h2 className="text-lg font-bold text-gray-800">Patient Register — {longDate(date)}</h2>
          <div className="flex flex-wrap gap-3 mt-3">
            <Stat label="Total" value={counts.total} tone="bg-teal-50 text-teal-700" />
            <Stat label="OP" value={counts.op} tone="bg-blue-50 text-blue-700" />
            <Stat label="IP" value={counts.ip} tone="bg-purple-50 text-purple-700" />
            <Stat label="New" value={counts.new} tone="bg-emerald-50 text-emerald-700" />
            <Stat label="Return" value={counts.returning} tone="bg-amber-50 text-amber-700" />
            <div className="ml-auto flex items-end gap-1 print:hidden">
              {['all', 'OP', 'IP'].map(t => (
                <button key={t} onClick={() => setTypeFilter(t)} className={`px-3 py-1 text-sm rounded-lg border ${typeFilter === t ? 'bg-teal-600 text-white border-teal-600' : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}>{t === 'all' ? 'All' : t}</button>
              ))}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="p-12 text-center text-gray-500">Loading…</div>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>{['#', 'Patient', 'MRD / IP', 'Age / Gender', 'Phone', 'Type', 'New / Return', 'Doctor', 'Check-in'].map(h => (
                  <th key={h} className="px-4 py-2.5 text-left text-xs font-medium text-gray-500 uppercase whitespace-nowrap">{h}</th>))}</tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {shown.length === 0 ? (
                  <tr><td colSpan={9} className="px-4 py-10 text-center text-gray-400">No patients on this date.</td></tr>
                ) : shown.map((r, i) => (
                  <tr key={r.id} onClick={() => openPatient(r.id)} className="hover:bg-teal-50 cursor-pointer">
                    <td className="px-4 py-2.5 text-gray-400">{i + 1}</td>
                    <td className="px-4 py-2.5 font-medium text-gray-900">{r.name}</td>
                    <td className="px-4 py-2.5 text-gray-600 whitespace-nowrap">{r.mrd || '—'}{r.ip && <span className="text-gray-400"> · {r.ip}</span>}</td>
                    <td className="px-4 py-2.5 text-gray-600 whitespace-nowrap">{[r.age, r.gender].filter(Boolean).join(' / ') || '—'}</td>
                    <td className="px-4 py-2.5 text-gray-600 whitespace-nowrap">{r.phone || '—'}</td>
                    <td className="px-4 py-2.5"><span className={`px-2 py-0.5 rounded-full text-xs font-medium ${r.type === 'IP' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}`}>{r.type}</span></td>
                    <td className="px-4 py-2.5"><span className={`px-2 py-0.5 rounded-full text-xs font-medium ${r.kind === 'New' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>{r.kind}</span></td>
                    <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap">{r.doctor}</td>
                    <td className="px-4 py-2.5 text-gray-600 whitespace-nowrap">{r.time || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="px-6 py-2 text-xs text-gray-400 border-t border-gray-100 print:hidden">
          A patient appears if they registered, were admitted, or were checked in on this date. Click a row to open the patient.
        </p>
      </div>
    </div>
  );
};

export default DailyPatientRegister;
