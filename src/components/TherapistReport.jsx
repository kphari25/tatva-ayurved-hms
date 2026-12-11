import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, X } from 'lucide-react';
import * as XLSX from 'xlsx';
import { buildTherapistReport } from '../lib/therapistReport';
import { fmtClock, fmtSpan } from '../lib/appointmentDuration';
import { formatDateOnly, todayLocalDateStr } from '../lib/formatDate';

const pad2 = (n) => String(n).padStart(2, '0');
const dateStr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const span = (mins) => (mins ? fmtSpan(mins) : '—');
const hours = (mins) => Math.round((mins / 60) * 100) / 100;
const dayLabel = (d) => formatDateOnly(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

const Th = ({ children, left }) => (
  <th className={`px-4 py-3 text-xs font-medium text-gray-500 uppercase ${left ? 'text-left' : 'text-right'}`}>{children}</th>
);
const Td = ({ children, className = 'text-gray-700' }) => (
  <td className={`px-4 py-3 text-sm text-right ${className}`}>{children}</td>
);
const extraClass = (mins) => (mins ? 'font-semibold text-orange-700' : 'text-gray-400');

const exportExcel = (rows, fileLabel) => {
  const book = XLSX.utils.book_new();
  const add = (name, data) => XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(data), name);
  add('Summary', rows.map(t => ({
    Therapist: t.name, 'Days Worked': t.daysWorked, Therapies: t.count, 'Therapy Hours': hours(t.minutes),
    'Extra Hours before 8 AM': hours(t.before), 'Extra Hours after 5 PM': hours(t.after), 'Total Extra Hours': hours(t.extra),
  })));
  add('Daily', rows.flatMap(t => t.days.map(d => ({
    Therapist: t.name, Date: d.date, Therapies: d.count, 'Start Time': fmtClock(d.start), 'End Time': fmtClock(d.end),
    'Therapy Hours': hours(d.minutes), 'Extra Hours before 8 AM': hours(d.before),
    'Extra Hours after 5 PM': hours(d.after), 'Total Extra Hours': hours(d.extra),
  }))));
  add('Sessions', rows.flatMap(t => t.days.flatMap(d => d.sessions.map(s => ({
    Therapist: t.name, Date: d.date, 'Start Time': fmtClock(s.start), 'End Time': fmtClock(s.end),
    Patient: s.patient, Type: s.type, Status: s.status, Times: s.source, 'Corrected By Hand': s.corrected ? 'Yes' : '', 'Duration Assumed': s.assumedDuration ? 'Yes' : '',
  })))));
  XLSX.writeFile(book, `Therapist_Report_${fileLabel}.xlsx`);
};

const DayRows = ({ day }) => {
  const [open, setOpen] = useState(false);
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <>
      <tr className="hover:bg-gray-50 cursor-pointer" onClick={() => setOpen(o => !o)}>
        <td className="px-4 py-3 text-sm font-medium text-gray-900 whitespace-nowrap">
          <button type="button" className="flex items-center gap-1" aria-expanded={open}>
            <Icon className="w-4 h-4 text-gray-400" /> {dayLabel(day.date)}
          </button>
        </td>
        <Td className="font-semibold text-gray-900">{day.count}</Td>
        <Td>{fmtClock(day.start)}</Td>
        <Td>{fmtClock(day.end)}</Td>
        <Td>{span(day.minutes)}</Td>
        <Td className={extraClass(day.before)}>{span(day.before)}</Td>
        <Td className={extraClass(day.after)}>{span(day.after)}</Td>
        <Td className={extraClass(day.extra)}>{span(day.extra)}</Td>
      </tr>
      {open && (
        <tr className="bg-gray-50">
          <td colSpan={8} className="px-10 py-3">
            <ul className="space-y-1 text-sm text-gray-700">
              {day.sessions.map(s => (
                <li key={s.id} className="flex flex-wrap gap-x-3">
                  <span className="font-medium w-44">{fmtClock(s.start)} – {fmtClock(s.end)}{s.assumedDuration ? ' *' : ''}</span>
                  <span>{s.patient || 'Patient'}</span>
                  <span className="text-gray-500">{s.type}</span>
                  <span className="text-gray-400">{s.status}</span>
                  <span className={s.source === 'Actual' ? 'text-emerald-700 font-medium' : s.source === 'Booked' ? 'text-gray-400' : 'text-orange-700 font-medium'}>
                    {s.source === 'Actual' ? 'Actual times' : s.source === 'Booked' ? 'Booked times' : s.source}{s.corrected ? ' (corrected)' : ''}
                  </span>
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  );
};

const TherapistDetail = ({ therapist, subtitle, onClose, onExport }) => (
  <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
    <div className="bg-white rounded-xl shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col">
      <div className="flex items-center justify-between gap-3 px-6 py-4 bg-teal-700 rounded-t-xl text-white">
        <div>
          <h3 className="text-lg font-bold">{therapist.name}</h3>
          <p className="text-teal-100 text-sm">
            {subtitle} · {therapist.count} therapies on {therapist.daysWorked} day{therapist.daysWorked === 1 ? '' : 's'} · {span(therapist.extra)} extra
          </p>
        </div>
        <div className="flex items-center gap-2">
          {therapist.count > 0 && (
            <button onClick={onExport} className="flex items-center gap-2 px-3 py-1.5 bg-white text-teal-700 rounded-lg text-sm font-medium hover:bg-teal-50">
              <Download className="w-4 h-4" /> Export
            </button>
          )}
          <button onClick={onClose} className="p-2 hover:bg-teal-600 rounded-lg" title="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>
      <div className="overflow-auto">
        {therapist.days.length === 0 ? (
          <p className="text-sm text-gray-400 text-center py-10">No therapies performed in this period.</p>
        ) : (
          <table className="w-full">
            <thead className="bg-gray-50 border-b sticky top-0">
              <tr>
                <Th left>Date</Th><Th>Therapies</Th><Th>Start</Th><Th>End</Th><Th>Therapy Time</Th>
                <Th>Before 8 AM</Th><Th>After 5 PM</Th><Th>Extra Hours</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {therapist.days.map(d => <DayRows key={d.date} day={d} />)}
            </tbody>
          </table>
        )}
      </div>
      <p className="px-6 py-3 text-xs text-gray-500 border-t border-gray-100">
        Click a date to see its sessions. * No duration was recorded on the booking, so the standard one is used.
      </p>
    </div>
  </div>
);

const TherapistReport = ({ appointments, therapists, range }) => {
  const [completedOnly, setCompletedOnly] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [from, to] = [dateStr(range[0]), dateStr(range[1])];

  const rows = useMemo(() => {
    const now = new Date();
    return buildTherapistReport({
      appointments, therapists, from, to, completedOnly,
      today: todayLocalDateStr(), nowMinutes: now.getHours() * 60 + now.getMinutes(),
    });
  }, [appointments, therapists, from, to, completedOnly]);

  const period = `${formatDateOnly(from)} to ${formatDateOnly(to)}`;
  const selected = rows.find(t => t.id === openId);
  const fileName = (who) => `${who}${from}_to_${to}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500 max-w-3xl">
          Therapies from {period}, taken from appointments with a therapist assigned. Times are those recorded with Start and End
          on the Live board, or the booked time and duration if not recorded; cancelled and unfinished sessions are left out. Extra hours are session time before 8:00 AM or after 5:00 PM.
        </p>
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={completedOnly} onChange={e => setCompletedOnly(e.target.checked)} className="rounded border-gray-300" />
          Only sessions marked completed
        </label>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <h3 className="font-bold text-gray-800">Therapists</h3>
          <button
            onClick={() => exportExcel(rows, fileName(''))}
            className="flex items-center gap-2 px-3 py-1.5 bg-teal-600 text-white rounded-lg text-sm font-medium hover:bg-teal-700"
          >
            <Download className="w-4 h-4" /> Export All
          </button>
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-gray-400 text-center py-8">No therapists found. Add therapists via User Management.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b">
                <tr>
                  <Th left>Therapist</Th><Th>Days Worked</Th><Th>Therapies</Th><Th>Therapy Time</Th>
                  <Th>Before 8 AM</Th><Th>After 5 PM</Th><Th>Extra Hours</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map(t => (
                  <tr key={t.id} className="hover:bg-gray-50 cursor-pointer" onClick={() => setOpenId(t.id)}>
                    <td className="px-4 py-3 text-sm font-medium">
                      <button type="button" className="text-teal-700 hover:underline">{t.name}</button>
                    </td>
                    <Td>{t.daysWorked}</Td>
                    <Td className="font-semibold text-gray-900">{t.count}</Td>
                    <Td>{span(t.minutes)}</Td>
                    <Td className={extraClass(t.before)}>{span(t.before)}</Td>
                    <Td className={extraClass(t.after)}>{span(t.after)}</Td>
                    <Td className={extraClass(t.extra)}>{span(t.extra)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selected && (
        <TherapistDetail
          therapist={selected}
          subtitle={period}
          onClose={() => setOpenId(null)}
          onExport={() => exportExcel([selected], fileName(`${selected.name.replace(/[^A-Za-z0-9-]+/g, '_')}_`))}
        />
      )}
    </div>
  );
};

export default TherapistReport;
