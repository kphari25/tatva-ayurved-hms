import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Calendar, Plus, X, Trash2, Pencil, ChevronLeft, ChevronRight, Clock, User, LayoutGrid, List, BarChart3, Search, Activity, Trash, MessageCircle } from 'lucide-react';
import { collection, getDocs, query, where, updateDoc, doc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { APPOINTMENT_BUCKETS, bucketForAppointment, APPOINTMENT_TYPE_COLORS, APPOINTMENT_TYPE_OPTIONS } from '../lib/appointmentBuckets';
import { createPendingIPPatient } from '../lib/pendingIPPatient';
import { loadDoctorsList, doctorWithDesignation } from '../lib/doctors';
import { ROOMS, ROOM_BOOKING_OPTIONS, parseRoomBookingKey, currentRoomName } from '../lib/rooms';
import { getOccupiedRooms } from '../lib/roomAvailability';
import { stayProblem, takenRooms } from '../lib/stays';
import { useRoomStays } from '../lib/useRoomStays';
import SessionPlanner from './SessionPlanner';
import DurationSelect from './DurationSelect';
import { useSessionPlanner } from '../lib/useSessionPlanner';
import { createAppointments } from '../lib/createAppointments';
import { useLeaveCheck } from '../lib/leave';
import LeaveWarning from './LeaveWarning';
import TherapistLiveBoard from './TherapistLiveBoard';
import TodayAppointmentsModal from './TodayAppointmentsModal';
import TherapistScheduleMessageModal from './TherapistScheduleMessageModal';
import { notifyDoctorsOfChange } from '../lib/doctorScheduleNotify';
import { notifyTherapistsOfChange } from '../lib/therapistScheduleNotify';
import AppointmentDeletionLog from './AppointmentDeletionLog';
import { deleteAppointmentWithLog } from '../lib/appointmentDeletion';
import { durationOf, toMinutes, fmtClock } from '../lib/appointmentDuration';
import { THERAPY_SLOT_STARTS, therapySlotIndex } from '../lib/therapyAvailability';

const STATUS_OPTIONS = ['scheduled', 'in-progress', 'completed', 'cancelled'];

const STATUS_STYLES = {
  scheduled: 'bg-gray-100 text-gray-800',
  'in-progress': 'bg-green-100 text-green-800',
  completed: 'bg-blue-100 text-blue-800',
  cancelled: 'bg-red-100 text-red-800',
};

const todayISO = () => toDateStr(new Date());

// ─── Consultation Outcome tracking ─────────────────────────────────────────
const OUTCOME_OPTIONS = [
  { id: 'consultation-only', label: 'Consultation Only' },
  { id: 'converted-ip', label: '→ IP' },
  { id: 'converted-op', label: '→ One-Day OP' },
];

const OUTCOME_STYLES = {
  'consultation-only': 'bg-gray-100 text-gray-800',
  'converted-ip': 'bg-purple-100 text-purple-800',
  'converted-op': 'bg-teal-100 text-teal-800',
};

const pad2 = (n) => String(n).padStart(2, '0');
const toDateStr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const toTimeStr = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

const outcomeQuickRanges = {
  week: () => {
    const now = new Date();
    const day = now.getDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const monday = new Date(now);
    monday.setDate(now.getDate() + diffToMonday);
    return [toDateStr(monday), toDateStr(now)];
  },
  month: () => {
    const now = new Date();
    return [toDateStr(new Date(now.getFullYear(), now.getMonth(), 1)), toDateStr(now)];
  },
  last30: () => {
    const now = new Date();
    const start = new Date(now);
    start.setDate(start.getDate() - 29);
    return [toDateStr(start), toDateStr(now)];
  },
};

// ─── Appointment Modal ────────────────────────────────────────────────────────
const AppointmentModal = ({ initialData, prefill, onClose, onSave, saving, therapists, doctors, patients = [] }) => {
  const isEditMode = !!initialData;
  const [formData, setFormData] = useState(
    initialData
      ? {
          ...initialData,
          therapistIds: initialData.therapistIds || (initialData.therapistId ? [initialData.therapistId] : []),
          therapistNames: initialData.therapistNames || (initialData.therapistName ? [initialData.therapistName] : []),
          therapyRoom: currentRoomName(initialData.therapy_room),
          end_date: initialData.end_date || initialData.date || '',
        }
      : { patient: '', time: '', type: '', date: todayISO(), called_in_date: toDateStr(new Date()), called_in_time: toTimeStr(new Date()), status: 'scheduled', therapistIds: [], therapistNames: [], doctorId: '', doctorName: '', patientId: '', room_number: '', room_type: '', therapyRoom: '', end_date: '', ...prefill }
  );
  const [error, setError] = useState('');
  const [occupiedNow, setOccupiedRooms] = useState(new Set());
  const linkedPatient = formData.patientId ? patients.find(p => p.id === formData.patientId) : null;
  const isIP = formData.type === 'IP' || linkedPatient?.patient_type === 'IP';
  // Date, time, therapists and room are kept per day by the planner.
  const planner = useSessionPlanner(() => [{ ...formData, date: formData.date || todayISO() }]);
  const leave = useLeaveCheck();
  // An IP booking is a stay from one date to another; rooms are offered by date.
  const isStay = formData.type === 'IP';
  const { stays, loaded: staysLoaded } = useRoomStays(isStay);
  const from = planner.sessions[0]?.date || '';
  const stayPatientId = formData.patientId || formData.patient_id;
  const occupiedRooms = isStay
    ? (from && formData.end_date ? takenRooms(stays, from, formData.end_date, { patientId: stayPatientId, appointmentId: initialData?.id }) : new Set())
    : occupiedNow;

  useEffect(() => {
    if (!isIP) return;
    getOccupiedRooms(linkedPatient?.id).then(setOccupiedRooms).catch(e => console.error('Error loading room occupancy:', e));
  }, [isIP, linkedPatient?.id]);

  // Existing-patient search on the Patient Name field — new appointments
  // only. Picking a match links patientId so saveAppointment can use the
  // real patient record instead of creating a duplicate (see loadPatients).
  const [patientSuggestions, setPatientSuggestions] = useState([]);
  const [showPatientDrop, setShowPatientDrop] = useState(false);
  const patientFieldRef = useRef(null);

  useEffect(() => {
    if (isEditMode) return;
    const handler = (e) => {
      if (patientFieldRef.current && !patientFieldRef.current.contains(e.target)) setShowPatientDrop(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [isEditMode]);

  const handlePatientNameChange = (value) => {
    setFormData(f => ({ ...f, patient: value, patientId: '' }));
    if (isEditMode || value.trim().length < 2) { setPatientSuggestions([]); setShowPatientDrop(false); return; }
    const q = value.trim().toLowerCase();
    const matches = patients.filter(p => {
      const fullName = `${p.first_name || ''} ${p.last_name || ''}`.toLowerCase();
      return fullName.includes(q) || (p.mrd_number || '').toLowerCase().includes(q) || (p.phone || '').includes(q);
    }).slice(0, 8);
    setPatientSuggestions(matches);
    setShowPatientDrop(true);
  };

  const handleSelectExistingPatient = (p) => {
    setShowPatientDrop(false);
    setPatientSuggestions([]);
    setFormData(f => ({ ...f, patient: `${p.first_name || ''} ${p.last_name || ''}`.trim(), patientId: p.id }));
  };

  const handleDoctorChange = (e) => {
    const selected = doctors.find(d => d.id === e.target.value);
    setFormData({
      ...formData,
      doctorId: selected ? selected.id : '',
      doctorName: selected ? selected.name : '',
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    e.currentTarget.scrollTop = 0; // so an error at the top is seen
    if (!formData.patient.trim()) {
      setError('Patient name, date, and time are required.');
      return;
    }
    if (!formData.called_in_date || !formData.called_in_time) {
      setError('Called-in date and time are required.');
      return;
    }
    if (formData.type === 'IP' && planner.sessions.length > 1) {
      setError('An IP stay is one booking with a From and To date. Remove the extra days.');
      return;
    }
    const { error: problem, bookings } = planner.build(formData, { excludeId: initialData?.id, original: initialData });
    if (problem) {
      setError(problem);
      return;
    }
    if (isStay && formData.status !== 'cancelled') {
      const clash = staysLoaded
        ? stayProblem({ from: bookings[0].date, to: formData.end_date, roomNumber: formData.room_number, patientId: stayPatientId, patientName: formData.patient, appointmentId: initialData?.id, original: initialData }, stays)
        : 'Still checking room availability. Please try again in a moment.';
      if (clash) {
        setError(clash);
        return;
      }
    }
    if (!leave.confirmBooking(bookings)) return;
    onSave(bookings);
  };

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md max-h-[calc(100vh-2rem)] flex flex-col">
        <div className="flex items-center justify-between px-6 py-4 border-b shrink-0">
          <h3 className="text-lg font-bold text-gray-900">
            {initialData ? 'Edit Appointment' : 'Add Appointment'}
          </h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto min-h-0">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg px-3 py-2">
              {error}
            </div>
          )}
          <div className="relative" ref={patientFieldRef}>
            <label className="block text-sm font-medium text-gray-700 mb-1">Patient Name</label>
            <div className="relative">
              {!isEditMode && <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />}
              <input
                type="text"
                value={formData.patient}
                onChange={(e) => handlePatientNameChange(e.target.value)}
                onFocus={() => !isEditMode && patientSuggestions.length > 0 && setShowPatientDrop(true)}
                className={`w-full border border-gray-300 rounded-lg py-2 focus:outline-none focus:ring-2 focus:ring-blue-500 ${!isEditMode ? 'pl-9 pr-3' : 'px-3'}`}
                placeholder={isEditMode ? 'e.g. Anjali Menon' : 'Search existing patients or type a new name…'}
              />
            </div>
            {!isEditMode && formData.patientId && (
              <p className="text-xs text-teal-600 mt-1">✓ Linked to existing patient record</p>
            )}
            {!isEditMode && showPatientDrop && patientSuggestions.length > 0 && (
              <div className="absolute z-20 left-0 right-0 top-full mt-1 bg-white border border-gray-200 rounded-lg shadow-xl max-h-56 overflow-y-auto">
                {patientSuggestions.map(p => (
                  <div
                    key={p.id}
                    onMouseDown={() => handleSelectExistingPatient(p)}
                    className="px-3 py-2 hover:bg-blue-50 cursor-pointer border-b border-gray-50 last:border-0"
                  >
                    <div className="font-medium text-sm text-gray-900">{p.first_name} {p.last_name}</div>
                    <div className="text-xs text-gray-500 flex gap-3">
                      {p.mrd_number && <span>{p.mrd_number}</span>}
                      {p.phone && <span>📞 {p.phone}</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Called-in Date</label>
              <input
                type="date"
                value={formData.called_in_date}
                onChange={(e) => setFormData({ ...formData, called_in_date: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Called-in Time</label>
              <input
                type="time"
                value={formData.called_in_time}
                onChange={(e) => setFormData({ ...formData, called_in_time: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Appointment Type</label>
            <select
              value={formData.type}
              onChange={(e) => setFormData({ ...formData, type: e.target.value })}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">— Select Type —</option>
              {APPOINTMENT_TYPE_OPTIONS.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>

          {isIP && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">🛏️ Room Number</label>
              <select
                value={formData.room_number && formData.room_type ? `${formData.room_number}|${formData.room_type}` : ''}
                onChange={(e) => {
                  const { number, type } = parseRoomBookingKey(e.target.value);
                  setFormData({ ...formData, room_number: number, room_type: type });
                }}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                <option value="">— Select Room —</option>
                {ROOM_BOOKING_OPTIONS.filter(o => !occupiedRooms.has(o.number) || o.number === formData.room_number).map(o => (
                  <option key={o.key} value={o.key}>Room {o.number} ({o.type} — ₹{o.rate}/day)</option>
                ))}
              </select>
              {ROOMS.every(r => occupiedRooms.has(r.number) && r.number !== formData.room_number) && (
                <p className="text-xs text-red-600 mt-1">{isStay ? 'No room is free for these dates.' : 'All rooms are currently occupied.'}</p>
              )}
              {isStay && !(from && formData.end_date) && (
                <p className="text-xs text-gray-500 mt-1">Choose the From and To dates below to see only the rooms free for them.</p>
              )}
            </div>
          )}

          {/* Doctor */}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">🩺 Doctor</label>
            <select
              value={formData.doctorId}
              onChange={handleDoctorChange}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-teal-500"
            >
              <option value="">— No Doctor Assigned —</option>
              {doctors.map(d => (
                <option key={d.id} value={d.id}>{d.name}{d.designation ? ` (${d.designation})` : ''}</option>
              ))}
            </select>
          </div>

          <LeaveWarning warnings={leave.warningsFor(planner.sessions.map(session => ({ ...formData, ...session })))} />

          <DurationSelect value={formData.duration_minutes} type={formData.type} onChange={(m) => setFormData(f => ({ ...f, duration_minutes: m }))} />
          <SessionPlanner
            planner={planner}
            base={formData}
            therapists={therapists}
            excludeId={initialData?.id}
            original={initialData}
            allowMultiple={!isStay}
            keepFirst={isEditMode}
            stay={isStay ? { to: formData.end_date, onToChange: (to) => setFormData(f => ({ ...f, end_date: to })) } : undefined}
          />
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Status</label>
            <select
              value={formData.status}
              onChange={(e) => setFormData({ ...formData, status: e.target.value })}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {STATUS_OPTIONS.map((s) => (
                <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>
              ))}
            </select>
          </div>
          <div className="flex gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : planner.sessions.length > 1
                ? (isEditMode ? `Save & add ${planner.sessions.length - 1} day${planner.sessions.length > 2 ? 's' : ''}` : `Save ${planner.sessions.length} Appointments`)
                : 'Save Appointment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

// ─── Day Detail Popup (from calendar cell click) ──────────────────────────────
const DayDetailPopup = ({ date, therapist, appointments, onClose }) => {
  const formatted = new Date(date + 'T00:00:00').toLocaleDateString('en-IN', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
  });
  return (
    <div className="fixed inset-0 bg-black bg-opacity-40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b bg-purple-600 rounded-t-xl">
          <div>
            <p className="font-bold text-white">{therapist.name}</p>
            <p className="text-purple-200 text-sm">{formatted}</p>
          </div>
          <button onClick={onClose} className="text-white hover:text-purple-200">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-4 space-y-2 max-h-72 overflow-y-auto">
          {appointments.length === 0 ? (
            <p className="text-center text-gray-500 py-6">No appointments — therapist is free</p>
          ) : (
            appointments.map(a => (
              <div key={a.id} className="flex items-start gap-3 p-2 rounded-lg bg-gray-50">
                <span className="text-blue-600 font-bold text-sm w-14 shrink-0">{a.time}</span>
                <div>
                  <p className="font-medium text-gray-900 text-sm">{a.patient}</p>
                  <p className="text-xs text-gray-500">{a.type}</p>
                  <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_STYLES[a.status] || STATUS_STYLES.scheduled}`}>
                    {a.status}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

// ─── Weekly Therapist Grid ────────────────────────────────────────────────────
const THERAPIST_COLORS = [
  'bg-purple-500', 'bg-blue-500', 'bg-pink-500', 'bg-emerald-500',
  'bg-orange-500', 'bg-indigo-500', 'bg-teal-500', 'bg-rose-500',
];

function getWeekDates(baseDate) {
  const d = new Date(baseDate + 'T00:00:00');
  const day = d.getDay();
  const monday = new Date(d);
  monday.setDate(d.getDate() - ((day + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const dd = new Date(monday);
    dd.setDate(monday.getDate() + i);
    return toDateStr(dd);
  });
}

const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const WeeklyGridView = ({ therapists, allAppointments, weekBase, setWeekBase, onAddAppointment }) => {
  const weekDates = getWeekDates(weekBase);
  const todayStr = todayISO();

  const shiftWeek = (dir) => {
    const d = new Date(weekBase + 'T00:00:00');
    d.setDate(d.getDate() + dir * 7);
    setWeekBase(toDateStr(d));
  };

  const weekLabel = `${new Date(weekDates[0] + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} – ${new Date(weekDates[6] + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`;

  // lookup: date → therapistId → session slot → appointments. A multi-therapist
  // appointment occupies the slot for every therapist assigned to it.
  const lookup = {};
  allAppointments.forEach(a => {
    const start = toMinutes(a.time);
    if (start === null) return;
    const slot = therapySlotIndex(start);
    const ids = (a.therapistIds && a.therapistIds.length) ? a.therapistIds : (a.therapistId ? [a.therapistId] : []);
    ids.forEach(id => {
      if (!lookup[a.date]) lookup[a.date] = {};
      if (!lookup[a.date][id]) lookup[a.date][id] = {};
      (lookup[a.date][id][slot] ||= []).push(a);
    });
  });

  const getApts = (date, therapistId, slot) => [...(lookup[date]?.[therapistId]?.[slot] || [])]
    .sort((a, b) => toMinutes(a.time) - toMinutes(b.time));

  if (therapists.length === 0) {
    return (
      <div className="bg-white rounded-xl shadow-md p-12 text-center text-gray-500">
        <User className="w-12 h-12 text-gray-300 mx-auto mb-3" />
        <p>No therapists found. Add therapists via User Management.</p>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-xl shadow-md overflow-hidden">
      {/* Header */}
      <div className="bg-gradient-to-r from-indigo-600 to-purple-600 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button onClick={() => shiftWeek(-1)} className="p-1.5 rounded-lg hover:bg-indigo-500 text-white">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <h2 className="text-lg font-bold text-white">{weekLabel}</h2>
          <button onClick={() => shiftWeek(1)} className="p-1.5 rounded-lg hover:bg-indigo-500 text-white">
            <ChevronRight className="w-5 h-5" />
          </button>
          <button onClick={() => setWeekBase(todayStr)} className="ml-2 text-xs bg-white text-indigo-700 px-3 py-1 rounded-full font-semibold hover:bg-indigo-50">
            This Week
          </button>
        </div>
        <div className="flex items-center gap-4 text-xs text-white">
          {therapists.slice(0, 5).map((t, i) => (
            <span key={t.id} className="flex items-center gap-1">
              <span className={`w-3 h-3 rounded-full inline-block ${THERAPIST_COLORS[i % THERAPIST_COLORS.length]}`}></span>
              {t.name}
            </span>
          ))}
          {therapists.length > 5 && <span>+{therapists.length - 5} more</span>}
        </div>
      </div>

      {/* Grid */}
      <div className="overflow-auto max-h-[70vh]">
        <table className="border-collapse text-xs" style={{ minWidth: `${120 + weekDates.length * therapists.length * 100}px` }}>
          <thead className="sticky top-0 z-20">
            {/* Day row */}
            <tr>
              <th className="sticky left-0 z-30 bg-gray-50 border border-gray-200 px-3 py-2 text-left font-bold text-gray-700 w-20 min-w-[5rem]">
                Time
              </th>
              {weekDates.map((date, di) => {
                const isToday = date === todayStr;
                return (
                  <th
                    key={date}
                    colSpan={therapists.length}
                    className={`border border-gray-200 px-2 py-2 text-center font-bold ${isToday ? 'bg-blue-100 text-blue-700' : 'bg-gray-50 text-gray-700'}`}
                  >
                    <div className="text-xs font-normal text-gray-500">{DAY_LABELS[di]}</div>
                    <div>{new Date(date + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</div>
                  </th>
                );
              })}
            </tr>
            {/* Therapist sub-row */}
            <tr>
              <th className="sticky left-0 z-30 bg-gray-50 border border-gray-200 px-3 py-1"></th>
              {weekDates.map((date) =>
                therapists.map((t, ti) => (
                  <th
                    key={`${date}-${t.id}`}
                    className="border border-gray-200 px-1 py-1 text-center bg-gray-50"
                    style={{ minWidth: '90px' }}
                  >
                    <span className={`inline-block px-2 py-0.5 rounded-full text-white text-[10px] font-semibold ${THERAPIST_COLORS[ti % THERAPIST_COLORS.length]}`}>
                      {t.name.split(' ')[0]}
                    </span>
                  </th>
                ))
              )}
            </tr>
          </thead>
          <tbody>
            {THERAPY_SLOT_STARTS.map((start, si) => (
              <tr key={start} className="border-t-2 border-gray-300">
                <td className="sticky left-0 z-10 bg-white border border-gray-200 px-3 py-1 font-semibold text-indigo-700 whitespace-nowrap">
                  {fmtClock(start)}
                </td>
                {weekDates.map((date) =>
                  therapists.map((t, ti) => {
                    const apts = getApts(date, t.id, si);
                    return (
                      <td
                        key={`${date}-${t.id}-${start}`}
                        className="border border-gray-100 p-0.5 align-top cursor-pointer transition-colors hover:bg-indigo-50"
                        style={{ minWidth: '90px', height: '44px' }}
                        onClick={() => onAddAppointment()}
                        title={apts.length ? apts.map(a => `${fmtClock(toMinutes(a.time))} ${a.patient} — ${a.type}`).join('\n') : 'Click to add'}
                      >
                        {apts.map(apt => (
                          <div key={apt.id} className={`rounded px-1 py-0.5 mb-0.5 text-white text-[10px] font-medium truncate ${THERAPIST_COLORS[ti % THERAPIST_COLORS.length]}`}>
                            <div className="font-semibold truncate">{apt.patient}</div>
                            <div className="opacity-80 truncate">{fmtClock(toMinutes(apt.time))}{apt.type ? ` · ${apt.type}` : ''}</div>
                          </div>
                        ))}
                      </td>
                    );
                  })
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Footer */}
      <div className="px-6 py-3 bg-gray-50 border-t flex items-center gap-6 text-sm text-gray-600">
        <span><strong>{therapists.length}</strong> therapists</span>
        <span><strong>{allAppointments.filter(a => weekDates.includes(a.date)).length}</strong> appointments this week</span>
        <button
          onClick={onAddAppointment}
          className="ml-auto flex items-center gap-1 px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-xs font-semibold"
        >
          <Plus className="w-3.5 h-3.5" /> Add Appointment
        </button>
      </div>
    </div>
  );
};

// ─── Monthly Calendar View ────────────────────────────────────────────────────
const MonthlyCalendarView = ({ therapists, allAppointments, calendarMonth, setCalendarMonth, onAddAppointment }) => {
  const [popup, setPopup] = useState(null); // { date, therapist, appointments }

  const year = calendarMonth.getFullYear();
  const month = calendarMonth.getMonth();

  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const daysInMonth = lastDay.getDate();

  const days = Array.from({ length: daysInMonth }, (_, i) => {
    const d = new Date(year, month, i + 1);
    return toDateStr(d);
  });

  const prevMonth = () => setCalendarMonth(new Date(year, month - 1, 1));
  const nextMonth = () => setCalendarMonth(new Date(year, month + 1, 1));
  const goToday = () => setCalendarMonth(new Date());

  const monthLabel = calendarMonth.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });

  // Build lookup: date → therapistId → appointments[]. A multi-therapist
  // appointment is counted against every therapist assigned to it.
  const lookup = {};
  allAppointments.forEach(a => {
    const ids = (a.therapistIds && a.therapistIds.length) ? a.therapistIds : (a.therapistId ? [a.therapistId] : []);
    ids.forEach(id => {
      if (!lookup[a.date]) lookup[a.date] = {};
      if (!lookup[a.date][id]) lookup[a.date][id] = [];
      lookup[a.date][id].push(a);
    });
  });

  const getCell = (date, therapistId) => lookup[date]?.[therapistId] || [];

  const todayStr = todayISO();

  // Color based on appointment count
  const cellColor = (count) => {
    if (count === 0) return 'bg-green-50 hover:bg-green-100 border-green-200';
    if (count === 1) return 'bg-yellow-50 hover:bg-yellow-100 border-yellow-300';
    if (count === 2) return 'bg-orange-50 hover:bg-orange-100 border-orange-300';
    return 'bg-red-50 hover:bg-red-100 border-red-300';
  };

  const dotColor = (count) => {
    if (count === 0) return '';
    if (count === 1) return 'bg-yellow-400';
    if (count === 2) return 'bg-orange-400';
    return 'bg-red-500';
  };

  if (therapists.length === 0) {
    return (
      <div className="bg-white rounded-xl shadow-md p-12 text-center text-gray-500">
        <User className="w-12 h-12 text-gray-300 mx-auto mb-3" />
        <p>No therapists found. Add therapists via User Management.</p>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-xl shadow-md overflow-hidden">
      {/* Calendar Header */}
      <div className="bg-gradient-to-r from-purple-600 to-purple-700 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <button onClick={prevMonth} className="p-1.5 rounded-lg hover:bg-purple-500 text-white">
            <ChevronLeft className="w-5 h-5" />
          </button>
          <h2 className="text-lg font-bold text-white">{monthLabel}</h2>
          <button onClick={nextMonth} className="p-1.5 rounded-lg hover:bg-purple-500 text-white">
            <ChevronRight className="w-5 h-5" />
          </button>
          <button onClick={goToday} className="ml-2 text-xs bg-white text-purple-700 px-3 py-1 rounded-full font-semibold hover:bg-purple-50">
            Today
          </button>
        </div>
        {/* Legend */}
        <div className="flex items-center gap-3 text-xs text-white">
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-green-300 inline-block"></span> Free</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-yellow-300 inline-block"></span> 1 session</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-orange-300 inline-block"></span> 2 sessions</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm bg-red-400 inline-block"></span> Busy (3+)</span>
        </div>
      </div>

      {/* Scrollable table */}
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse text-xs">
          <thead>
            <tr className="bg-gray-50">
              {/* Therapist column header */}
              <th className="sticky left-0 z-10 bg-gray-50 border border-gray-200 px-3 py-3 text-left font-bold text-gray-700 min-w-36">
                Therapist
              </th>
              {days.map(date => {
                const d = new Date(date + 'T00:00:00');
                const isToday = date === todayStr;
                return (
                  <th
                    key={date}
                    className={`border border-gray-200 px-1 py-2 text-center font-medium min-w-10 ${isToday ? 'bg-blue-100 text-blue-700' : 'text-gray-600'}`}
                  >
                    <div className="font-bold">{d.getDate()}</div>
                    <div className="text-gray-400 font-normal">{d.toLocaleDateString('en-IN', { weekday: 'short' })}</div>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {therapists.map((therapist, idx) => (
              <tr key={therapist.id} className={idx % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'}>
                {/* Therapist name */}
                <td className="sticky left-0 z-10 border border-gray-200 px-3 py-2 font-semibold text-gray-800 bg-inherit">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-full bg-purple-100 flex items-center justify-center text-purple-700 font-bold text-xs shrink-0">
                      {therapist.name?.[0]?.toUpperCase() || '?'}
                    </div>
                    <span className="truncate max-w-24">{therapist.name}</span>
                  </div>
                </td>
                {/* Day cells */}
                {days.map(date => {
                  const apts = getCell(date, therapist.id);
                  const count = apts.length;
                  const isToday = date === todayStr;
                  return (
                    <td
                      key={date}
                      className={`border border-gray-200 p-1 text-center cursor-pointer transition-colors ${cellColor(count)} ${isToday ? 'ring-1 ring-inset ring-blue-400' : ''}`}
                      onClick={() => setPopup({ date, therapist, appointments: apts })}
                      title={count === 0 ? 'Available' : `${count} appointment${count > 1 ? 's' : ''}`}
                    >
                      {count > 0 ? (
                        <div className="flex flex-col items-center gap-0.5">
                          <span className={`w-2 h-2 rounded-full ${dotColor(count)}`}></span>
                          <span className="font-bold text-gray-700">{count}</span>
                        </div>
                      ) : (
                        <span className="text-green-400 text-lg leading-none">·</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Summary row */}
      <div className="px-6 py-3 bg-gray-50 border-t flex items-center gap-6 text-sm text-gray-600">
        <span><strong>{therapists.length}</strong> therapists</span>
        <span><strong>{daysInMonth}</strong> days in month</span>
        <span><strong>{allAppointments.filter(a => a.date.startsWith(`${year}-${String(month+1).padStart(2,'0')}`)).length}</strong> appointments this month</span>
        <button
          onClick={onAddAppointment}
          className="ml-auto flex items-center gap-1 px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-xs font-semibold"
        >
          <Plus className="w-3.5 h-3.5" /> Add Appointment
        </button>
      </div>

      {/* Day detail popup */}
      {popup && (
        <DayDetailPopup
          date={popup.date}
          therapist={popup.therapist}
          appointments={popup.appointments}
          onClose={() => setPopup(null)}
        />
      )}
    </div>
  );
};

// ─── Main Component ───────────────────────────────────────────────────────────
const AppointmentScheduling = ({ isAdmin, stayRequest, onStayRequestHandled }) => {
  const [view, setView] = useState('daily'); // 'daily' | 'live' | 'weekly' | 'monthly' | 'outcomes' | 'deleted' (admins)
  const [selectedDate, setSelectedDate] = useState(todayISO());
  const [calendarMonth, setCalendarMonth] = useState(new Date());
  const [weekBase, setWeekBase] = useState(todayISO());
  const [appointments, setAppointments] = useState([]);
  const [allAppointments, setAllAppointments] = useState([]);
  const [therapists, setTherapists] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [patients, setPatients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [showToday, setShowToday] = useState(false);
  const [showScheduleMessage, setShowScheduleMessage] = useState(false);
  const [doctorNotice, setDoctorNotice] = useState('');
  const closeToday = useCallback(() => setShowToday(false), []);
  const [editingAppointment, setEditingAppointment] = useState(null);
  const [prefill, setPrefill] = useState(undefined);
  const [outcomeRangeMode, setOutcomeRangeMode] = useState('month');
  const [outcomeCustomStart, setOutcomeCustomStart] = useState('');
  const [outcomeCustomEnd, setOutcomeCustomEnd] = useState('');

  useEffect(() => { loadTherapists(); loadDoctors(); loadPatients(); loadAllAppointments(); }, []);
  useEffect(() => { loadAppointments(); }, [selectedDate]);
  // A free day clicked on the room timeline opens a new IP stay for that room.
  useEffect(() => {
    if (!stayRequest) return;
    const [type] = ROOMS.find(r => r.number === stayRequest.room_number)?.types || [];
    setEditingAppointment(null);
    setPrefill({ type: 'IP', date: stayRequest.date, room_number: stayRequest.room_number, room_type: type || '' });
    setShowModal(true);
    onStayRequestHandled();
  }, [stayRequest]);

  const loadTherapists = async () => {
    try {
      const snap = await getDocs(query(collection(db, 'users'), where('role', '==', 'therapist')));
      setTherapists(snap.docs.map(d => ({ id: d.id, name: d.data().name || d.data().email, ...d.data() })));
    } catch (error) {
      console.error('Error loading therapists:', error);
    }
  };

  // Existing-patient search on the Add Appointment form — without this, an
  // IP-type booking for an already-registered patient (typed by name, no
  // autocomplete) always fell through to createPendingIPPatient below and
  // created a second, disconnected patient record instead of linking to the
  // real one (same class of duplicate-patient bug fixed on Dashboard's Add
  // Appointment earlier).
  const loadPatients = async () => {
    try {
      const snap = await getDocs(collection(db, 'patients'));
      setPatients(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (error) {
      console.error('Error loading patients:', error);
    }
  };

  const loadDoctors = async () => {
    try {
      // HR employees + any doctor login added via User Management (see
      // lib/doctors.js — the two don't otherwise sync).
      setDoctors(await loadDoctorsList());
    } catch (error) {
      console.error('Error loading doctors:', error);
    }
  };

  const loadAllAppointments = async () => {
    try {
      const snap = await getDocs(collection(db, 'appointments'));
      setAllAppointments(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    } catch (error) {
      console.error('Error loading all appointments:', error);
    }
  };

  const loadAppointments = async () => {
    try {
      setLoading(true);
      const snap = await getDocs(query(collection(db, 'appointments'), where('date', '==', selectedDate)));
      const data = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
      setAppointments(data);
    } catch (error) {
      console.error('Error loading appointments:', error);
    } finally {
      setLoading(false);
    }
  };

  const shiftDate = (days) => {
    const d = new Date(selectedDate + 'T00:00:00');
    d.setDate(d.getDate() + days);
    setSelectedDate(toDateStr(d));
  };

  const openAddModal = () => { setEditingAppointment(null); setPrefill(undefined); setShowModal(true); };
  const openEditModal = (apt) => { setEditingAppointment(apt); setShowModal(true); };

  // `bookings` is one entry per day. In an edit the first is the appointment
  // being edited and any others are days added to it.
  const saveAppointment = async (bookings) => {
    const formData = bookings[0];
    try {
      setSaving(true);
      const linkedPatient = formData.patientId ? patients.find(p => p.id === formData.patientId) : null;
      const isIPBooking = formData.type === 'IP' || linkedPatient?.patient_type === 'IP';
      const toPayload = (formData) => ({
        patient: formData.patient,
        called_in_date: formData.called_in_date || '',
        called_in_time: formData.called_in_time || '',
        time: formData.time,
        duration_minutes: formData.duration_minutes || durationOf(formData),
        type: formData.type,
        date: formData.date,
        status: formData.status,
        therapistIds: formData.therapistIds || [],
        therapistNames: formData.therapistNames || [],
        doctorId: formData.doctorId || '',
        doctorName: formData.doctorName || '',
        room_number: isIPBooking ? (formData.room_number || '') : '',
        room_type: isIPBooking ? (formData.room_type || '') : '',
        therapy_room: formData.therapyRoom || '',
        end_date: formData.type === 'IP' ? (formData.end_date || '') : '',
      });
      if (editingAppointment) {
        await updateDoc(doc(db, 'appointments', editingAppointment.id), toPayload(formData));
        if (bookings.length > 1) {
          const seriesId = editingAppointment.series_id || editingAppointment.id;
          const patientId = editingAppointment.patient_id || formData.patientId;
          const createdAt = new Date().toISOString();
          await createAppointments(bookings.slice(1).map(b => ({
            ...toPayload(b),
            ...(patientId ? { patient_id: patientId } : {}),
            ...(editingAppointment.phone ? { phone: editingAppointment.phone } : {}),
            ...(editingAppointment.lead_id ? { lead_id: editingAppointment.lead_id } : {}),
            contact_status: 'called_in',
            createdAt,
          })), seriesId);
          await updateDoc(doc(db, 'appointments', editingAppointment.id), { series_id: seriesId });
        }
      } else {
        const createdAt = new Date().toISOString();
        const [newApptRef] = await createAppointments(bookings.map(b => ({
          ...toPayload(b),
          ...(b.patientId ? { patient_id: b.patientId } : {}),
          createdAt,
        })));

        if (formData.type === 'IP') {
          if (formData.patientId) {
            // Matched an existing patient in the search above — flag their
            // record instead of creating a duplicate, same condition
            // Dashboard's existing-patient booking uses.
            try {
              const existing = patients.find(p => p.id === formData.patientId);
              if (existing?.admission_status !== 'admitted' && existing?.admission_status !== 'pending_admission') {
                await updateDoc(doc(db, 'patients', formData.patientId), {
                  patient_type: 'IP',
                  admission_status: 'pending_admission',
                });
              }
            } catch (statusError) {
              console.error('⚠️ Failed to flag patient as pending admission:', statusError);
            }
          } else {
            try {
              const newPatientId = await createPendingIPPatient(formData.patient, '');
              await updateDoc(doc(db, 'appointments', newApptRef.id), { patient_id: newPatientId });
            } catch (patientError) {
              console.error('⚠️ Failed to create pending-admission patient record:', patientError);
            }
          }
        }
      }
      // Doctors are told of a new or moved appointment; this runs alongside, not before, the save finishing.
      const stored = editingAppointment;
      Promise.all(bookings.flatMap((b, i) => {
        const change = { before: i === 0 ? stored : null, after: toPayload(b), today: todayISO() };
        return [notifyDoctorsOfChange({ ...change, doctors }), notifyTherapistsOfChange(change)];
      })).then(notes => setDoctorNotice(notes.filter(Boolean).join(' ')));
      setShowModal(false);
      setEditingAppointment(null);
      await loadAllAppointments();
      if (bookings.some(b => b.date === selectedDate)) {
        await loadAppointments();
      } else {
        setSelectedDate(formData.date);
      }
    } catch (error) {
      console.error('Error saving appointment:', error);
      alert('Failed to save appointment. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const deleteAppointment = async (aptId) => {
    if (!window.confirm('Remove this appointment?')) return;
    try {
      await deleteAppointmentWithLog(aptId, 'Scheduling');
      setAppointments(prev => prev.filter(a => a.id !== aptId));
      setAllAppointments(prev => prev.filter(a => a.id !== aptId));
    } catch (error) {
      console.error('Error deleting appointment:', error);
      alert('Failed to delete appointment. Please try again.');
    }
  };

  const updateOutcome = async (aptId, outcome) => {
    try {
      const currentUser = JSON.parse(localStorage.getItem('currentUser') || '{}');
      const payload = {
        consultation_outcome: outcome,
        outcome_updated_at: new Date().toISOString(),
        outcome_updated_by: currentUser.email || '',
      };
      await updateDoc(doc(db, 'appointments', aptId), payload);
      setAllAppointments(prev => prev.map(a => (a.id === aptId ? { ...a, ...payload } : a)));
      setAppointments(prev => prev.map(a => (a.id === aptId ? { ...a, ...payload } : a)));
    } catch (error) {
      console.error('Error updating outcome:', error);
      alert('Failed to update outcome. Please try again.');
    }
  };

  const outcomeRange = useMemo(() => {
    if (outcomeRangeMode === 'custom') {
      const now = new Date();
      return [outcomeCustomStart || outcomeQuickRanges.month()[0], outcomeCustomEnd || toDateStr(now)];
    }
    return outcomeQuickRanges[outcomeRangeMode]();
  }, [outcomeRangeMode, outcomeCustomStart, outcomeCustomEnd]);

  const outcomeAppointments = useMemo(() => {
    const [start, end] = outcomeRange;
    return allAppointments
      .filter(a => a.date >= start && a.date <= end)
      .sort((a, b) => (b.date + (a.time || '')).localeCompare(a.date + (b.time || '')));
  }, [allAppointments, outcomeRange]);

  const outcomeSummary = useMemo(() => {
    const total = outcomeAppointments.length;
    const cancelled = outcomeAppointments.filter(a => a.status === 'cancelled').length;
    const consultationOnly = outcomeAppointments.filter(a => a.consultation_outcome === 'consultation-only').length;
    const convertedIp = outcomeAppointments.filter(a => a.consultation_outcome === 'converted-ip').length;
    const convertedOp = outcomeAppointments.filter(a => a.consultation_outcome === 'converted-op').length;
    const conversions = convertedIp + convertedOp;
    const conversionRate = total > 0 ? ((conversions / total) * 100).toFixed(1) : '0.0';
    return { total, cancelled, consultationOnly, convertedIp, convertedOp, conversionRate };
  }, [outcomeAppointments]);

  const formattedDate = new Date(selectedDate + 'T00:00:00').toLocaleDateString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });

  const therapistSchedule = therapists.map(t => ({
    ...t,
    appointments: appointments.filter(a => a.therapistId === t.id),
  })).filter(t => t.appointments.length > 0);

  return (
    <div className="p-6 bg-gray-50 min-h-screen">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <h1 className="text-3xl font-bold text-gray-800">Scheduling</h1>
          <p className="text-gray-600">Manage patient appointments</p>
        </div>
        <div className="flex items-center gap-3">
          {/* View toggle */}
          <div className="flex bg-white border border-gray-200 rounded-lg overflow-hidden shadow-sm">
            <button
              onClick={() => { setView('daily'); setSelectedDate(todayISO()); setShowToday(true); }}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium transition-colors ${view === 'daily' ? 'bg-blue-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}
            >
              <List className="w-4 h-4" /> Today
            </button>
            <button
              onClick={() => setView('live')}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium transition-colors ${view === 'live' ? 'bg-emerald-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}
            >
              <Activity className="w-4 h-4" /> Live
            </button>
            <button
              onClick={() => setView('weekly')}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium transition-colors ${view === 'weekly' ? 'bg-indigo-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}
            >
              <Calendar className="w-4 h-4" /> Weekly
            </button>
            <button
              onClick={() => setView('monthly')}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium transition-colors ${view === 'monthly' ? 'bg-purple-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}
            >
              <LayoutGrid className="w-4 h-4" /> Monthly
            </button>
            <button
              onClick={() => setView('outcomes')}
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium transition-colors ${view === 'outcomes' ? 'bg-teal-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}
            >
              <BarChart3 className="w-4 h-4" /> Outcomes
            </button>
            {isAdmin && (
              <button
                onClick={() => setView('deleted')}
                className={`flex items-center gap-2 px-4 py-2 text-sm font-medium transition-colors ${view === 'deleted' ? 'bg-red-600 text-white' : 'text-gray-600 hover:bg-gray-50'}`}
              >
                <Trash className="w-4 h-4" /> Deleted
              </button>
            )}
          </div>
          <button
            onClick={openAddModal}
            className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
          >
            <Plus className="w-4 h-4" /> Add Appointment
          </button>
        </div>
      </div>

      {doctorNotice && (
        <div className="mb-4 flex items-start justify-between gap-3 px-4 py-3 bg-amber-50 border border-amber-200 text-amber-800 text-sm rounded-lg">
          <span>{doctorNotice}</span>
          <button onClick={() => setDoctorNotice('')} aria-label="Dismiss" className="shrink-0 hover:text-amber-950"><X className="w-4 h-4" /></button>
        </div>
      )}

      {view === 'live' && <TherapistLiveBoard therapists={therapists} />}

      {isAdmin && view === 'deleted' && <AppointmentDeletionLog />}

      {/* ── Weekly Grid View ── */}
      {view === 'weekly' && (
        <WeeklyGridView
          therapists={therapists}
          allAppointments={allAppointments}
          weekBase={weekBase}
          setWeekBase={setWeekBase}
          onAddAppointment={openAddModal}
        />
      )}

      {/* ── Monthly Calendar View ── */}
      {view === 'monthly' && (
        <MonthlyCalendarView
          therapists={therapists}
          allAppointments={allAppointments}
          calendarMonth={calendarMonth}
          setCalendarMonth={setCalendarMonth}
          onAddAppointment={openAddModal}
        />
      )}

      {/* ── Outcomes View ── */}
      {view === 'outcomes' && (
        <div>
          {/* Range control */}
          <div className="flex flex-wrap items-center gap-2 mb-6">
            {[
              { id: 'week', label: 'This Week' },
              { id: 'month', label: 'This Month' },
              { id: 'last30', label: 'Last 30 Days' },
              { id: 'custom', label: 'Custom' },
            ].map(opt => (
              <button
                key={opt.id}
                onClick={() => setOutcomeRangeMode(opt.id)}
                className={`px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                  outcomeRangeMode === opt.id ? 'bg-teal-600 text-white' : 'bg-white text-gray-600 border border-gray-300 hover:bg-gray-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
            {outcomeRangeMode === 'custom' && (
              <div className="flex items-center gap-2 bg-white border border-gray-300 rounded-lg px-3 py-1.5">
                <Calendar className="w-4 h-4 text-gray-400" />
                <input
                  type="date"
                  value={outcomeCustomStart}
                  onChange={(e) => setOutcomeCustomStart(e.target.value)}
                  className="text-sm outline-none"
                />
                <span className="text-gray-400">to</span>
                <input
                  type="date"
                  value={outcomeCustomEnd}
                  onChange={(e) => setOutcomeCustomEnd(e.target.value)}
                  className="text-sm outline-none"
                />
              </div>
            )}
          </div>

          {/* Summary cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-6">
            {[
              { label: 'Total Appointments (Calls)', value: outcomeSummary.total, color: 'text-gray-800' },
              { label: 'Cancelled', value: outcomeSummary.cancelled, color: 'text-red-600' },
              { label: 'Consultation Only', value: outcomeSummary.consultationOnly, color: 'text-gray-600' },
              { label: 'Converted → IP', value: outcomeSummary.convertedIp, color: 'text-purple-600' },
              { label: 'Converted → OP', value: outcomeSummary.convertedOp, color: 'text-teal-600' },
              { label: 'Conversion Rate', value: `${outcomeSummary.conversionRate}%`, color: 'text-green-600' },
            ].map(card => (
              <div key={card.label} className="bg-white rounded-xl shadow-sm border border-gray-200 p-4">
                <p className="text-xs text-gray-500">{card.label}</p>
                <p className={`text-2xl font-bold mt-1 ${card.color}`}>{card.value}</p>
              </div>
            ))}
          </div>

          {/* Table */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr className="text-left text-gray-500">
                    <th className="px-4 py-3 font-medium">Date</th>
                    <th className="px-4 py-3 font-medium">Time</th>
                    <th className="px-4 py-3 font-medium">Patient</th>
                    <th className="px-4 py-3 font-medium">Type</th>
                    <th className="px-4 py-3 font-medium">Doctor</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Outcome</th>
                  </tr>
                </thead>
                <tbody>
                  {outcomeAppointments.map(apt => (
                    <tr key={apt.id} className="border-t border-gray-100 hover:bg-gray-50">
                      <td className="px-4 py-3">{apt.date}</td>
                      <td className="px-4 py-3">{apt.time}</td>
                      <td className="px-4 py-3 font-medium text-gray-800">{apt.patient}</td>
                      <td className="px-4 py-3 text-gray-600">{apt.type}</td>
                      <td className="px-4 py-3 text-gray-600">{apt.doctorName ? doctorWithDesignation(doctors, apt.doctorName) : '—'}</td>
                      <td className="px-4 py-3">
                        <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${STATUS_STYLES[apt.status] || STATUS_STYLES.scheduled}`}>
                          {apt.status ? apt.status.charAt(0).toUpperCase() + apt.status.slice(1) : 'Scheduled'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {apt.status === 'completed' ? (
                          <div className="flex flex-wrap gap-1">
                            {OUTCOME_OPTIONS.map(opt => (
                              <button
                                key={opt.id}
                                onClick={() => updateOutcome(apt.id, opt.id)}
                                className={`px-2 py-1 rounded-full text-xs font-semibold transition-colors ${
                                  apt.consultation_outcome === opt.id
                                    ? OUTCOME_STYLES[opt.id]
                                    : 'bg-gray-50 text-gray-400 hover:bg-gray-100'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        ) : apt.status === 'cancelled' ? (
                          <span className="text-xs text-gray-400">—</span>
                        ) : (
                          <span className="text-xs text-gray-400">Pending</span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {outcomeAppointments.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-gray-400">
                        No appointments found for this period
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── Daily View ── */}
      {view === 'daily' && (
        <>
          {/* Date Navigator */}
          <div className="bg-white rounded-xl shadow-md p-4 mb-6 flex items-center justify-between">
            <button onClick={() => shiftDate(-1)} className="p-2 rounded-lg hover:bg-gray-100 text-gray-600">
              <ChevronLeft className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-3">
              <Calendar className="w-5 h-5 text-blue-600" />
              <span className="font-semibold text-gray-900">{formattedDate}</span>
              {selectedDate !== todayISO() && (
                <button onClick={() => setSelectedDate(todayISO())} className="text-xs text-blue-600 hover:underline ml-2">
                  Jump to today
                </button>
              )}
              <button
                onClick={() => setShowScheduleMessage(true)}
                className="flex items-center gap-1 ml-2 px-3 py-1 text-xs font-medium text-green-700 border border-green-600 rounded-lg hover:bg-green-50"
                title="Build one WhatsApp message with every therapist's schedule for this day"
              >
                <MessageCircle className="w-3.5 h-3.5" /> Therapist schedule
              </button>
            </div>
            <button onClick={() => shiftDate(1)} className="p-2 rounded-lg hover:bg-gray-100 text-gray-600">
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Appointments — sectioned by type: Consultation / Ayurvedic Therapy / Follow Up */}
            <div className="lg:col-span-2 bg-white rounded-xl shadow-md overflow-hidden">
              <div className="bg-gradient-to-r from-blue-600 to-blue-700 px-6 py-4 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <Clock className="w-5 h-5 text-white" />
                  <h2 className="text-lg font-bold text-white">Appointments</h2>
                </div>
                <span className="bg-white text-blue-700 px-3 py-1 rounded-full text-sm font-semibold">
                  {appointments.length} Total
                </span>
              </div>
              {loading ? (
                <div className="p-8 text-center text-gray-500">Loading...</div>
              ) : appointments.length === 0 ? (
                <div className="p-8 text-center text-gray-500">
                  <Calendar className="w-12 h-12 text-gray-300 mx-auto mb-2" />
                  <p>No appointments scheduled for this day</p>
                </div>
              ) : (
                <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-4">
                  {APPOINTMENT_BUCKETS.map(bucketName => {
                    const color = APPOINTMENT_TYPE_COLORS[bucketName];
                    const Icon = color.icon;
                    const bucketAppts = appointments.filter(apt => bucketForAppointment(apt) === bucketName);
                    return (
                      <div key={bucketName} className="rounded-xl border border-gray-200 bg-gray-50/60 flex flex-col overflow-hidden">
                        <div className={`flex items-center gap-2 px-4 py-3 bg-gradient-to-r ${color.gradient}`}>
                          <Icon className="w-4 h-4 text-white shrink-0" />
                          <h3 className="font-bold text-white text-sm flex-1 leading-tight">{bucketName}</h3>
                          <span className="bg-white/25 text-white text-xs font-bold px-2 py-0.5 rounded-full">{bucketAppts.length}</span>
                        </div>
                        <div className="p-3 space-y-2.5 max-h-[32rem] overflow-y-auto flex-1">
                          {bucketAppts.length === 0 ? (
                            <p className="text-xs text-gray-400 text-center py-8">No {bucketName.toLowerCase()} today</p>
                          ) : (
                            bucketAppts.map(apt => (
                              <div key={apt.id} className={`rounded-lg border-l-4 ${color.border} bg-white p-3 shadow-sm hover:shadow-md transition-shadow`}>
                                <div className="flex items-start justify-between gap-2">
                                  <p className={`text-sm font-bold ${color.time}`}>{apt.time}</p>
                                  <div className="flex items-center gap-0.5">
                                    <button
                                      onClick={() => openEditModal(apt)}
                                      className="p-1 text-gray-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                                      title="Edit appointment"
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      onClick={() => deleteAppointment(apt.id)}
                                      className="p-1 text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                                      title="Remove appointment"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                                <p className="font-semibold text-gray-900 text-sm mt-0.5">{apt.patient}</p>
                                {apt.type && (
                                  <p className="text-xs text-gray-500 mt-0.5 truncate" title={apt.type}>{apt.type}</p>
                                )}
                                {apt.doctorName && (
                                  <p className="text-xs text-teal-700 flex items-center gap-1 mt-1.5">
                                    🩺 {doctorWithDesignation(doctors, apt.doctorName)}
                                  </p>
                                )}
                                {(apt.therapistNames?.length > 0 || apt.therapistName) && (
                                  <p className="text-xs text-purple-600 flex items-center gap-1 mt-0.5">
                                    <User className="w-3 h-3" />
                                    {apt.therapistNames?.length > 0 ? apt.therapistNames.join(', ') : apt.therapistName}
                                  </p>
                                )}
                                {apt.therapy_room && <p className="text-xs text-gray-600 mt-0.5">🚪 {apt.therapy_room}</p>}
                                <span className={`inline-block mt-2 px-2 py-0.5 rounded-full text-xs font-semibold ${STATUS_STYLES[apt.status] || STATUS_STYLES.scheduled}`}>
                                  {apt.status ? apt.status.charAt(0).toUpperCase() + apt.status.slice(1) : 'Scheduled'}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Therapist Schedule Panel */}
            <div className="bg-white rounded-xl shadow-md overflow-hidden">
              <div className="bg-gradient-to-r from-purple-600 to-purple-700 px-6 py-4 flex items-center gap-3">
                <User className="w-5 h-5 text-white" />
                <h2 className="text-lg font-bold text-white">Therapist Schedule</h2>
              </div>
              <div className="divide-y divide-gray-100">
                {therapists.length === 0 ? (
                  <div className="p-6 text-center text-gray-500 text-sm">
                    No therapists found. Add therapists via User Management.
                  </div>
                ) : (
                  therapists.map(t => {
                    const apts = appointments.filter(a => (a.therapistIds?.length ? a.therapistIds.includes(t.id) : a.therapistId === t.id));
                    const isBusy = apts.length > 0;
                    return (
                      <div key={t.id} className="p-4">
                        <div className="flex items-center justify-between mb-2">
                          <p className="font-semibold text-gray-900 text-sm">{t.name}</p>
                          <span className={`text-xs px-2 py-0.5 rounded-full font-semibold ${isBusy ? 'bg-orange-100 text-orange-700' : 'bg-green-100 text-green-700'}`}>
                            {isBusy ? `${apts.length} session${apts.length !== 1 ? 's' : ''}` : 'Available'}
                          </span>
                        </div>
                        {apts.length > 0 && (
                          <div className="space-y-1">
                            {apts.map(a => (
                              <div key={a.id} className="flex items-center gap-2 text-xs text-gray-600">
                                <span className="font-medium text-blue-600 w-12">{a.time}</span>
                                <span className="truncate">{a.patient}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {showScheduleMessage && (
        <TherapistScheduleMessageModal
          date={selectedDate}
          appointments={appointments}
          therapists={therapists}
          onClose={() => setShowScheduleMessage(false)}
        />
      )}

      {showToday && (
        <TodayAppointmentsModal therapists={therapists} statusStyles={STATUS_STYLES} onClose={closeToday} />
      )}

      {showModal && (
        <AppointmentModal
          initialData={editingAppointment}
          prefill={prefill}
          onClose={() => { setShowModal(false); setEditingAppointment(null); }}
          onSave={saveAppointment}
          saving={saving}
          therapists={therapists}
          doctors={doctors}
          patients={patients}
        />
      )}
    </div>
  );
};

export default AppointmentScheduling;
