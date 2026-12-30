import React, { useState, useEffect } from 'react';
import {
  Users, Search, Plus, Edit, Eye, Trash2,
  Phone, Mail, Calendar, MapPin, Activity,
  X, FileText, Download, Filter, CalendarPlus,
  Stethoscope, Clock, MessageSquare, CheckCircle, AlertCircle, Send,
  ClipboardList, UserRound, BookOpen, Pill, BedDouble, LogOut, RotateCcw
} from 'lucide-react';
import { db } from '../lib/firebase';
import { collection, getDocs, doc, deleteDoc, query, orderBy, where, addDoc, updateDoc } from 'firebase/firestore';
import { appointmentMessage, doctorAppointmentMessage, appointmentTemplate, doctorAppointmentTemplate, whatsappApiEnabled } from '../lib/whatsapp';
import WhatsAppSendDialog from './WhatsAppSendDialog';
import { withDrPrefix } from '../lib/formatDoctorName';
import { loadDoctorsList, doctorWithDesignation } from '../lib/doctors';
import { fetchLatestDischargeSummary } from '../lib/dischargeSummary';
import { addDaysToDateString, formatDateOnly, todayLocalDateStr } from '../lib/formatDate';
import { ROOMS, ROOM_BOOKING_OPTIONS, parseRoomBookingKey } from '../lib/rooms';
import { DURATION_OPTIONS, defaultDurationFor, isTherapyType, fmtClock, fmtSpan } from '../lib/appointmentDuration';
import { THERAPY_SLOT_STARTS, clockValue } from '../lib/therapyAvailability';
import { getOccupiedRooms, applyReservedRoomOnAdmission } from '../lib/roomAvailability';
import { stayProblem, takenRooms, stayDays, arrivalBooking, expectedStayDays } from '../lib/stays';
import { useRoomStays } from '../lib/useRoomStays';
import { useLeaveCheck } from '../lib/leave';
import LeaveWarning from './LeaveWarning';
import DischargeSummaryModal from './DischargeSummaryModal';
import IPDailyProgressModal from './IPDailyProgressModal';
import IPCaseSheetModal from './IPCaseSheetModal';
import OPCaseSheetModal from './OPCaseSheetModal';
import PrescriptionModal from './PrescriptionModal';
import PatientRegistrationNew from './PatientRegistrationNew';

const PatientPortal = ({ onAddPatient, initialPatientId, onInitialPatientHandled }) => {
  console.log('🔵 PatientPortal rendered, onAddPatient prop:', typeof onAddPatient);
  
  const [patients, setPatients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterGender, setFilterGender] = useState('all');
  const [filterPatientType, setFilterPatientType] = useState('all');
  const [filterCategory, setFilterCategory] = useState('all');
  const [filterStatus, setFilterStatus] = useState('active');
  const [selectedPatient, setSelectedPatient] = useState(null);
  const [showDetails, setShowDetails] = useState(false);
  // Visit History in the Patient Details modal — every appointment ever
  // booked against this patient_id (Dashboard's existing-patient booking
  // flow), most recent first, with a Checked In badge for whichever ones
  // front desk actually marked arrived (see Dashboard's handleCheckInAppointment).
  const [visitHistory, setVisitHistory] = useState([]);
  const [visitHistoryLoading, setVisitHistoryLoading] = useState(false);

  // Discharge summary & daily progress state
  const [showDischargeSummary, setShowDischargeSummary] = useState(false);
  const [dischargeSummaryPatient, setDischargeSummaryPatient] = useState(null);
  const [dischargeSummaryExisting, setDischargeSummaryExisting] = useState(null);
  const [showDailyProgress, setShowDailyProgress] = useState(false);
  const [dailyProgressPatient, setDailyProgressPatient] = useState(null);
  const [showCaseSheet, setShowCaseSheet] = useState(false);
  const [caseSheetPatient, setCaseSheetPatient] = useState(null);
  const [showOPCaseSheet, setShowOPCaseSheet] = useState(false);
  const [opCaseSheetPatient, setOpCaseSheetPatient] = useState(null);
  const [showPrescription, setShowPrescription] = useState(false);
  const [prescriptionPatient, setPrescriptionPatient] = useState(null);
  const [showEditPatient, setShowEditPatient] = useState(false);
  const [editingPatient, setEditingPatient] = useState(null);

  // Returning-patient check-in: look up by name + phone across all
  // statuses (not just the active tab), then check them in through the full
  // registration-style edit form (returningCheckInPatient) — same fields as
  // New Patient Registration, plus a consultation fee when it's been 30+
  // days since their last visit.
  const [showReturningPatient, setShowReturningPatient] = useState(false);
  const [returningName, setReturningName] = useState('');
  const [returningPhone, setReturningPhone] = useState('');
  const [returningCheckInPatient, setReturningCheckInPatient] = useState(null);
  const [showAssignDoctor, setShowAssignDoctor] = useState(false);
  const [assignDoctorPatient, setAssignDoctorPatient] = useState(null);
  const [assignDoctorName, setAssignDoctorName] = useState('');
  const [assignDoctorSaving, setAssignDoctorSaving] = useState(false);

  // Admit / expected-stay state — captures admission date + expected length
  // of stay so Dashboard can compute a live checkout date.
  const [showAdmitModal, setShowAdmitModal] = useState(false);
  const [admitPatientTarget, setAdmitPatientTarget] = useState(null);
  const [admitForm, setAdmitForm] = useState({ admission_date: '', expected_stay_days: '' });
  const [admitSaving, setAdmitSaving] = useState(false);

  // Appointment scheduling state
  const [showAppointmentModal, setShowAppointmentModal] = useState(false);
  const [appointmentPatient, setAppointmentPatient] = useState(null);
  const [doctors, setDoctors] = useState([]);
  const leave = useLeaveCheck();
  const [apptSaving, setApptSaving] = useState(false);
  // Per recipient: null | 'sent' | 'failed' | 'ready' (waiting for the one-click Open WhatsApp), plus the message to open
  const [apptWAStatus, setApptWAStatus] = useState({ patient: null, doctor: null });
  const [apptWAMessages, setApptWAMessages] = useState({ patient: null, doctor: null }); // { phone, template, chatMessage } per recipient
  const [waDialog, setWaDialog] = useState(null); // { key, phone, template, chatMessage } — confirm-before-send dialog
  const [apptForm, setApptForm] = useState({
    appointment_type: 'Consultation',
    doctor_id: '',
    doctor_name: '',
    doctor_phone: '',
    called_in_date: '',
    called_in_time: '',
    date: '',
    time: '',
    duration_minutes: 30,
    notes: '',
    room_number: '',
    room_type: '',
    end_date: '',
    send_whatsapp_patient: true,
    send_whatsapp_doctor: true,
  });
  const [occupiedNow, setApptOccupiedRooms] = useState(new Set());
  // An IP booking is a stay from one date to another; rooms are offered by date.
  const isStay = apptForm.appointment_type === 'IP';
  const { stays, loaded: staysLoaded } = useRoomStays(showAppointmentModal && isStay);
  const apptOccupiedRooms = isStay
    ? (apptForm.date && apptForm.end_date ? takenRooms(stays, apptForm.date, apptForm.end_date, { patientId: appointmentPatient?.id }) : new Set())
    : occupiedNow;
  const [savedAppt, setSavedAppt] = useState(null);
  const [apptReactivated, setApptReactivated] = useState(false);

  // Load patients on component mount
  useEffect(() => {
    loadPatients();
    loadDoctors();
  }, []);

  const loadDoctors = async () => {
    try {
      // HR employees + any doctor login added via User Management (see
      // lib/doctors.js — the two don't otherwise sync).
      setDoctors(await loadDoctorsList());
    } catch (e) {
      // silently ignore — doctor list is optional
    }
  };

  const openAppointmentModal = (patient) => {
    const now = new Date();
    setAppointmentPatient(patient);
    setApptForm({
      appointment_type: 'Consultation',
      doctor_id: '',
      doctor_name: '',
      doctor_phone: '',
      called_in_date: now.toISOString().split('T')[0],
      called_in_time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      date: '',
      time: '',
      duration_minutes: 30,
      notes: '',
      room_number: '',
      room_type: '',
      end_date: '',
      send_whatsapp_patient: true,
      send_whatsapp_doctor: true,
    });
    setApptWAStatus({ patient: null, doctor: null });
    setApptWAMessages({ patient: null, doctor: null });
    setSavedAppt(null);
    setApptReactivated(false);
    setShowAppointmentModal(true);
    if (patient?.patient_type === 'IP') {
      getOccupiedRooms(patient.id).then(setApptOccupiedRooms).catch(e => console.error('Error loading room occupancy:', e));
    } else {
      setApptOccupiedRooms(new Set());
    }
  };

  const handleDoctorChange = (doctorId) => {
    if (!doctorId) {
      setApptForm(f => ({ ...f, doctor_id: '', doctor_name: '', doctor_phone: '' }));
      return;
    }
    if (doctorId === '__manual__') {
      setApptForm(f => ({ ...f, doctor_id: '__manual__', doctor_name: '', doctor_phone: '' }));
      return;
    }
    const doc = doctors.find(d => d.id === doctorId);
    if (doc) {
      setApptForm(f => ({
        ...f,
        doctor_id: doctorId,
        doctor_name: doc.name || '',
        doctor_phone: doc.phone || '',
      }));
    }
  };

  const handleSaveAppointment = async () => {
    if (!apptForm.date || !apptForm.time || !apptForm.doctor_name) {
      alert('Please fill in Date, Time, and Doctor Name.');
      return;
    }
    if (!apptForm.called_in_date || !apptForm.called_in_time) {
      alert('Please fill in the Called-in Date and Time.');
      return;
    }
    if (isStay) {
      const clash = staysLoaded
        ? stayProblem({ from: apptForm.date, to: apptForm.end_date, roomNumber: apptForm.room_number, patientId: appointmentPatient.id, patientName: `${appointmentPatient.first_name} ${appointmentPatient.last_name}` }, stays)
        : 'Still checking room availability. Please try again in a moment.';
      if (clash) { alert(clash); return; }
    }
    if (!leave.confirmBooking([{ date: apptForm.date, doctorId: apptForm.doctor_id, doctorName: apptForm.doctor_name }])) return;
    setApptSaving(true);
    try {
      const patientDisplayName = `${appointmentPatient.first_name} ${appointmentPatient.last_name}`;
      const apptData = {
        // Same `appointments` collection/schema the Dashboard and Scheduling
        // module read from — this used to write to a separate
        // `patient_appointments` collection that nothing else ever queried,
        // so appointments booked here never showed up on the Dashboard.
        patient: patientDisplayName,
        patient_id: appointmentPatient.id,
        patient_name: patientDisplayName,
        patient_phone: appointmentPatient.phone || '',
        mrd_number: appointmentPatient.mrd_number || appointmentPatient.patient_number || '',
        ip_number: appointmentPatient.ip_number || '',
        type: apptForm.appointment_type,
        appointment_type: apptForm.appointment_type,
        doctorId: apptForm.doctor_id,
        doctor_id: apptForm.doctor_id,
        doctorName: apptForm.doctor_name,
        doctor_name: apptForm.doctor_name,
        doctor_phone: apptForm.doctor_phone,
        called_in_date: apptForm.called_in_date,
        called_in_time: apptForm.called_in_time,
        date: apptForm.date,
        time: apptForm.time,
        duration_minutes: apptForm.duration_minutes,
        notes: apptForm.notes,
        room_number: appointmentPatient.patient_type === 'IP' ? (apptForm.room_number || '') : '',
        room_type: appointmentPatient.patient_type === 'IP' ? (apptForm.room_type || '') : '',
        end_date: isStay ? apptForm.end_date : '',
        status: 'scheduled',
        createdAt: new Date().toISOString(),
        created_at: new Date().toISOString(),
      };
      const ref = await addDoc(collection(db, 'appointments'), apptData);
      setSavedAppt({ id: ref.id, ...apptData });

      // Booking an appointment for a discharged/checked-out patient means
      // they're back for a visit — reactivate them so they don't stay stuck
      // under Inactive with a live appointment on the books.
      let reactivated = false;
      const awaitsAdmission = isStay && !['admitted', 'pending_admission'].includes(appointmentPatient.admission_status);
      if (awaitsAdmission) {
        const patientId = appointmentPatient.id || appointmentPatient.firebaseId;
        const flags = { patient_type: 'IP', admission_status: 'pending_admission' };
        await updateDoc(doc(db, 'patients', patientId), flags);
        setPatients(prev => prev.map(p => (p.id || p.firebaseId) === patientId ? { ...p, ...flags } : p));
        reactivated = appointmentPatient.admission_status === 'discharged';
        setAppointmentPatient(prev => prev ? { ...prev, ...flags } : prev);
      } else if (appointmentPatient.admission_status === 'discharged') {
        const patientId = appointmentPatient.id || appointmentPatient.firebaseId;
        await updateDoc(doc(db, 'patients', patientId), { admission_status: null });
        setPatients(prev => prev.map(p => (p.id || p.firebaseId) === patientId ? { ...p, admission_status: null } : p));
        setAppointmentPatient(prev => prev ? { ...prev, admission_status: null } : prev);
        reactivated = true;
      }
      setApptReactivated(reactivated);

      // WhatsApp confirmations. Nothing is sent here: each requested recipient
      // gets a row on the confirmation screen, and pressing it opens the
      // confirm-before-send dialog (the API send once VITE_WHATSAPP_API_ENABLED
      // is on, otherwise the one-click chat — a click is needed because
      // browsers block a window opened after an async save).
      const waDetails = {
        appointmentType: apptForm.appointment_type,
        doctorName: withDrPrefix(apptForm.doctor_name) || 'our team',
        date: apptForm.date,
        time: apptForm.time,
        notes: apptForm.notes,
        patientName: apptData.patient_name,
        mrdNumber: apptData.mrd_number,
      };
      const newStatus = { patient: null, doctor: null };
      const newMessages = { patient: null, doctor: null };

      if (apptForm.send_whatsapp_patient && appointmentPatient.phone) {
        newMessages.patient = {
          phone: appointmentPatient.phone,
          template: appointmentTemplate(appointmentPatient.first_name, waDetails),
          chatMessage: appointmentMessage(appointmentPatient.first_name, waDetails),
        };
        newStatus.patient = 'ready';
      }
      if (apptForm.send_whatsapp_doctor && apptForm.doctor_phone) {
        newMessages.doctor = {
          phone: apptForm.doctor_phone,
          template: doctorAppointmentTemplate(withDrPrefix(apptForm.doctor_name), waDetails),
          chatMessage: doctorAppointmentMessage(withDrPrefix(apptForm.doctor_name), waDetails),
        };
        newStatus.doctor = 'ready';
      }
      setApptWAMessages(newMessages);
      setApptWAStatus(newStatus);
    } catch (err) {
      alert('Error saving appointment: ' + err.message);
    } finally {
      setApptSaving(false);
    }
  };

  const loadPatients = async () => {
    setLoading(true);
    try {
      // Load from Firebase
      const patientsRef = collection(db, 'patients');
      const q = query(patientsRef, orderBy('created_at', 'desc'));
      const snapshot = await getDocs(q);
      
      const patientsData = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      
      console.log('✅ Loaded patients from Firebase:', patientsData.length);
      setPatients(patientsData);
    } catch (error) {
      console.error('Error loading patients:', error);
      alert('Error loading patients: ' + error.message);
    } finally {
      setLoading(false);
    }
  };

  const openAssignDoctorModal = (patient) => {
    setAssignDoctorPatient(patient);
    setAssignDoctorName(patient.assigned_doctor || '');
    setShowAssignDoctor(true);
  };

  const handleSaveAssignDoctor = async () => {
    const patient = assignDoctorPatient;
    setAssignDoctorSaving(true);
    try {
      await updateDoc(doc(db, 'patients', patient.id || patient.firebaseId), { assigned_doctor: assignDoctorName });
      setPatients(prev => prev.map(p =>
        (p.id || p.firebaseId) === (patient.id || patient.firebaseId)
          ? { ...p, assigned_doctor: assignDoctorName }
          : p
      ));
      setShowAssignDoctor(false);
      setAssignDoctorPatient(null);
    } catch (e) {
      alert('Failed to assign doctor: ' + e.message);
    } finally {
      setAssignDoctorSaving(false);
    }
  };

  // Opens the Admit / Edit Stay modal — same modal for first-time admission
  // (sets admission_status too) and for adjusting an already-admitted
  // patient's dates later (e.g. an extended stay), so there's one place
  // that keeps admission_date + expected_stay_days consistent.
  const openAdmitModal = async (patient) => {
    const form = {
      admission_date: patient.admission_date || new Date().toISOString().split('T')[0],
      expected_stay_days: patient.expected_stay_days != null ? String(patient.expected_stay_days) : '',
    };
    // Admitting against a booking: fill the stay from its From and To dates.
    if (patient.admission_status === 'pending_admission') {
      try {
        const snap = await getDocs(query(collection(db, 'appointments'), where('patient_id', '==', patient.id || patient.firebaseId), where('type', '==', 'IP')));
        const today = todayLocalDateStr();
        const days = expectedStayDays(arrivalBooking(snap.docs.map(d => d.data()), today), today);
        if (days) Object.assign(form, { admission_date: today, expected_stay_days: String(days) });
      } catch (e) {
        console.error('Error loading the IP booking for admission:', e);
      }
    }
    setAdmitPatientTarget(patient);
    setAdmitForm(form);
    setShowAdmitModal(true);
  };

  const handleSaveAdmit = async () => {
    if (!admitPatientTarget) return;
    if (!admitForm.admission_date) { alert('Please select an admission date.'); return; }
    setAdmitSaving(true);
    try {
      const patientId = admitPatientTarget.id || admitPatientTarget.firebaseId;
      const days = admitForm.expected_stay_days === '' ? null : Number(admitForm.expected_stay_days);
      const update = {
        admission_date: admitForm.admission_date,
        ...(admitPatientTarget.admission_status === 'pending_admission' ? { admission_status: 'admitted' } : {}),
        ...(days != null ? { expected_stay_days: days } : {}),
      };
      await updateDoc(doc(db, 'patients', patientId), update);

      // First-time admission — carry the room picked at booking into the IP
      // Case Sheet right away, so Room Management shows this patient as
      // occupying it immediately instead of staying blank until staff
      // separately open and save the case sheet.
      if (admitPatientTarget.admission_status === 'pending_admission') {
        try {
          await applyReservedRoomOnAdmission(patientId, { ...admitPatientTarget, ...update });
        } catch (roomError) {
          console.error('⚠️ Failed to carry reserved room into IP Case Sheet:', roomError);
        }
      }

      setPatients(prev => prev.map(p => (p.id || p.firebaseId) === patientId ? { ...p, ...update } : p));
      setShowAdmitModal(false);
      setAdmitPatientTarget(null);
    } catch (e) {
      alert('Failed to save: ' + e.message);
    } finally {
      setAdmitSaving(false);
    }
  };

  const handleDelete = async (patientId) => {
    if (!confirm('Are you sure you want to delete this patient?')) return;

    try {
      // Delete from Firebase
      await deleteDoc(doc(db, 'patients', patientId));
      
      console.log('✅ Patient deleted from Firebase');
      // Reload patients
      loadPatients();
      alert('✅ Patient deleted successfully!');
    } catch (error) {
      console.error('Error deleting patient:', error);
      alert('Error deleting patient: ' + error.message);
    }
  };

  const viewPatientDetails = (patient) => {
    setSelectedPatient(patient);
    setShowDetails(true);
  };

  // Loads this patient's Visit History whenever the details modal opens for
  // them — sorted most-recent-first client-side rather than via orderBy, so
  // it doesn't need a composite index alongside the patient_id filter.
  useEffect(() => {
    if (!showDetails || !selectedPatient) { setVisitHistory([]); return; }
    const patientId = selectedPatient.id || selectedPatient.firebaseId;
    if (!patientId) { setVisitHistory([]); return; }
    setVisitHistoryLoading(true);
    getDocs(query(collection(db, 'appointments'), where('patient_id', '==', patientId)))
      .then(snap => {
        const appts = snap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .sort((a, b) => `${b.date || ''} ${b.time || ''}`.localeCompare(`${a.date || ''} ${a.time || ''}`));
        setVisitHistory(appts);
      })
      .catch(error => {
        console.error('Error loading visit history:', error);
        setVisitHistory([]);
      })
      .finally(() => setVisitHistoryLoading(false));
  }, [showDetails, selectedPatient]);

  // Resumes an already-started Discharge Summary instead of always opening a
  // blank form (which used to create a brand-new duplicate doc on every save).
  const openDischargeSummary = async (patient) => {
    setDischargeSummaryPatient(patient);
    setDischargeSummaryExisting(await fetchLatestDischargeSummary(patient.id));
    setShowDischargeSummary(true);
  };

  // OP has no room/mess billing to settle, so checkout is a direct status
  // flip rather than the full IP Discharge Management workflow — it reuses
  // the same admission_status field so the Active/Inactive badge, default
  // list, and Discharged filter all treat OP and IP checkouts identically.
  const handleOpCheckout = async (patient) => {
    const patientId = patient.id || patient.firebaseId;
    const name = `${patient.first_name || ''} ${patient.last_name || ''}`.trim();
    if (!window.confirm(`Check out ${name || 'this patient'}? They'll move to Inactive and drop out of the active list (still findable by search).`)) return;
    try {
      await updateDoc(doc(db, 'patients', patientId), { admission_status: 'discharged' });
      setPatients(prev => prev.map(p => (p.id || p.firebaseId) === patientId ? { ...p, admission_status: 'discharged' } : p));
    } catch (error) {
      console.error('Error checking out patient:', error);
      alert('Failed to check out patient: ' + error.message);
    }
  };

  // Inline General / PNC switch in the list's Category column — saves
  // straight away, rolling the dropdown back if the write fails.
  const handleCategoryChange = async (patient, category) => {
    const patientId = patient.id || patient.firebaseId;
    const previous = patient.patient_category || 'General';
    const apply = (value) => setPatients(prev => prev.map(p => (p.id || p.firebaseId) === patientId ? { ...p, patient_category: value } : p));
    apply(category);
    try {
      await updateDoc(doc(db, 'patients', patientId), { patient_category: category, updated_at: new Date().toISOString() });
    } catch (error) {
      console.error('Error updating patient category:', error);
      apply(previous);
      alert('Failed to update category: ' + error.message);
    }
  };

  // Undo for an OP checkout or an IP discharge marked by mistake — moves the
  // patient back to Active without re-running the full admission workflow.
  const handleReactivate = async (patient) => {
    const patientId = patient.id || patient.firebaseId;
    const name = `${patient.first_name || ''} ${patient.last_name || ''}`.trim();
    if (!window.confirm(`Reactivate ${name || 'this patient'}? They'll move back to Active.`)) return false;
    try {
      await updateDoc(doc(db, 'patients', patientId), { admission_status: null });
      setPatients(prev => prev.map(p => (p.id || p.firebaseId) === patientId ? { ...p, admission_status: null } : p));
      return true;
    } catch (error) {
      console.error('Error reactivating patient:', error);
      alert('Failed to reactivate patient: ' + error.message);
      return false;
    }
  };

  // Returning-patient check-in flow.
  const closeReturningPatientModal = () => {
    setShowReturningPatient(false);
    setReturningName('');
    setReturningPhone('');
  };

  // Opens the full registration-style edit form for this patient — actual
  // reactivation, last_visit_date, and the consultation-fee prompt all
  // happen inside PatientRegistrationNew once it's saved (returningCheckIn mode).
  const openReturningCheckIn = (patient) => {
    closeReturningPatientModal();
    setReturningCheckInPatient(patient);
  };

  const returningPatientMatches = (returningName.trim() || returningPhone.trim())
    ? patients.filter(p => {
        const n = returningName.trim().toLowerCase();
        const ph = returningPhone.trim().toLowerCase();
        const fullName = `${p.first_name || ''} ${p.last_name || ''}`.toLowerCase();
        const matchesName = !n || fullName.includes(n);
        const matchesPhone = !ph ||
          (p.phone || '').toLowerCase().includes(ph) ||
          (p.alternate_phone || '').toLowerCase().includes(ph);
        return matchesName && matchesPhone;
      })
    : [];

  // Opens a specific patient's details when navigated here from elsewhere
  // (e.g. clicking an appointment on the Dashboard) — mirrors the App-level
  // 'navigate' custom-event pattern already used for cross-view jumps.
  useEffect(() => {
    if (!initialPatientId || patients.length === 0) return;
    const patient = patients.find(p => p.id === initialPatientId);
    if (patient) viewPatientDetails(patient);
    onInitialPatientHandled && onInitialPatientHandled();
  }, [initialPatientId, patients]);

  // Filter patients based on search and gender
  const filteredPatients = patients.filter(patient => {
    const s = searchTerm.toLowerCase();
    const matchesSearch =
      (patient.first_name?.toLowerCase() || '').includes(s) ||
      (patient.last_name?.toLowerCase() || '').includes(s) ||
      (`${patient.first_name || ''} ${patient.last_name || ''}`.toLowerCase()).includes(s) ||
      (patient.patient_number?.toLowerCase() || '').includes(s) ||
      (patient.mrd_number?.toLowerCase() || '').includes(s) ||
      (patient.ip_number?.toLowerCase() || '').includes(s) ||
      (patient.phone?.toLowerCase() || '').includes(s) ||
      (patient.email?.toLowerCase() || '').includes(s);

    const matchesGender =
      filterGender === 'all' ||
      patient.gender?.toLowerCase() === filterGender.toLowerCase();

    const matchesType =
      filterPatientType === 'all' ||
      (patient.patient_type || 'OP') === filterPatientType;

    const matchesCategory =
      filterCategory === 'all' ||
      (patient.patient_category || 'General') === filterCategory;

    // Discharged patients are hidden by default (same rule Dashboard's IP
    // list already uses) so they don't linger in the active roster forever —
    // but a name/MRD/phone search should still be able to recall them, so the
    // status filter only applies when the search box is empty.
    const matchesStatus =
      !!s ||
      filterStatus === 'all' ||
      (filterStatus === 'discharged' ? patient.admission_status === 'discharged' : patient.admission_status !== 'discharged');

    return matchesSearch && matchesGender && matchesType && matchesCategory && matchesStatus;
  });

  const calculateAge = (dob) => {
    if (!dob) return 'N/A';
    const birthDate = new Date(dob);
    const today = new Date();
    let age = today.getFullYear() - birthDate.getFullYear();
    const monthDiff = today.getMonth() - birthDate.getMonth();
    if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birthDate.getDate())) {
      age--;
    }
    return age;
  };

  return (
    <div className="p-4 sm:p-6 bg-gray-50 min-h-screen">
      {/* Header */}
      <div className="mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-gray-800 flex items-center">
              <Users className="w-8 h-8 text-teal-600 mr-3" />
              Patient Portal
            </h1>
            <p className="text-gray-600 mt-1">View and manage all registered patients</p>
          </div>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            <button
              onClick={() => setShowReturningPatient(true)}
              className="flex items-center justify-center space-x-2 px-5 py-3 bg-white border border-teal-600 text-teal-700 rounded-lg hover:bg-teal-50 transition-colors"
              title="Look up an inactive patient by name + phone and check them back in"
            >
              <RotateCcw className="w-5 h-5" />
              <span>Returning Patient Check-In</span>
            </button>
            <button
              onClick={() => {
                console.log('🟢 New Patient button clicked!');
                console.log('🟢 onAddPatient type:', typeof onAddPatient);
                console.log('🟢 onAddPatient value:', onAddPatient);
                if (onAddPatient) {
                  console.log('🟢 Calling onAddPatient...');
                  onAddPatient();
                  console.log('🟢 onAddPatient called!');
                } else {
                  console.error('❌ onAddPatient is undefined!');
                }
              }}
              className="flex items-center justify-center space-x-2 px-6 py-3 bg-teal-600 text-white rounded-lg hover:bg-teal-700 transition-colors shadow-lg"
            >
              <Plus className="w-5 h-5" />
              <span>Register New Patient</span>
            </button>
          </div>
        </div>

        {/* Stats Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
          <div className="bg-white rounded-lg shadow-sm p-4 border border-gray-200">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-gray-600">Total Patients</p>
                <p className="text-2xl font-bold text-gray-800">{patients.length}</p>
              </div>
              <div className="w-12 h-12 bg-blue-100 rounded-full flex items-center justify-center">
                <Users className="w-6 h-6 text-blue-600" />
              </div>
            </div>
          </div>

          <div className="bg-white rounded-lg shadow-sm p-4 border border-gray-200">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-gray-600">Male</p>
                <p className="text-2xl font-bold text-gray-800">
                  {patients.filter(p => p.gender?.toLowerCase() === 'male').length}
                </p>
              </div>
              <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center">
                <Activity className="w-6 h-6 text-green-600" />
              </div>
            </div>
          </div>

          <div className="bg-white rounded-lg shadow-sm p-4 border border-gray-200">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-gray-600">Female</p>
                <p className="text-2xl font-bold text-gray-800">
                  {patients.filter(p => p.gender?.toLowerCase() === 'female').length}
                </p>
              </div>
              <div className="w-12 h-12 bg-pink-100 rounded-full flex items-center justify-center">
                <Activity className="w-6 h-6 text-pink-600" />
              </div>
            </div>
          </div>

          <div className="bg-white rounded-lg shadow-sm p-4 border border-gray-200">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-gray-600">Active</p>
                <p className="text-2xl font-bold text-gray-800">
                  {patients.filter(p => p.admission_status !== 'discharged').length}
                </p>
              </div>
              <div className="w-12 h-12 bg-teal-100 rounded-full flex items-center justify-center">
                <Activity className="w-6 h-6 text-teal-600" />
              </div>
            </div>
          </div>
        </div>

        {/* Status Tabs — discharged/checked-out patients live under Inactive.
            A search bypasses the status filter (see matchesStatus below) so
            discharged patients stay findable by name/MRD/phone even while on
            the Active tab; while searching, highlight "All Patients" instead
            of the tab actually selected so what's lit up matches what's shown. */}
        <div className="flex flex-wrap border-b border-gray-200 mb-4">
          {[
            { key: 'active', label: 'Active', count: patients.filter(p => p.admission_status !== 'discharged').length },
            { key: 'discharged', label: 'Inactive / Discharged', count: patients.filter(p => p.admission_status === 'discharged').length },
            { key: 'all', label: 'All Patients', count: patients.length },
          ].map(tab => {
            const displayedTabKey = searchTerm.trim() ? 'all' : filterStatus;
            return (
              <button
                key={tab.key}
                onClick={() => setFilterStatus(tab.key)}
                className={`px-3 sm:px-5 py-3 font-medium text-sm border-b-2 transition-colors whitespace-nowrap ${
                  displayedTabKey === tab.key
                    ? 'border-teal-600 text-teal-700'
                    : 'border-transparent text-gray-500 hover:text-gray-800'
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            );
          })}
        </div>
        {searchTerm.trim() && filterStatus !== 'all' && (
          <p className="text-xs text-gray-500 -mt-2 mb-4">
            Searching across all patients, including Inactive/Discharged. Clear the search to return to the {filterStatus === 'active' ? 'Active' : 'Inactive / Discharged'} tab.
          </p>
        )}

        {/* Search and Filter */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5 text-gray-400" />
            <input
              type="text"
              placeholder="Search by name, MRD number, IP number, phone, or email..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
            />
          </div>

          <div className="flex items-center gap-2">
            <Filter className="w-5 h-5 text-gray-600 shrink-0 hidden sm:block" />
            <select
              value={filterGender}
              onChange={(e) => setFilterGender(e.target.value)}
              className="flex-1 sm:flex-none px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
            >
              <option value="all">All Genders</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="other">Other</option>
            </select>
            <select
              value={filterPatientType}
              onChange={(e) => setFilterPatientType(e.target.value)}
              className="flex-1 sm:flex-none px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
            >
              <option value="all">All Types</option>
              <option value="IP">IP (In-Patient)</option>
              <option value="OP">OP (Out-Patient)</option>
            </select>
            <select
              value={filterCategory}
              onChange={(e) => setFilterCategory(e.target.value)}
              className="flex-1 sm:flex-none px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-transparent outline-none"
            >
              <option value="all">All Categories</option>
              <option value="General">General</option>
              <option value="PNC">PNC</option>
              <option value="Online Consultation">Online Consultation</option>
            </select>
          </div>

          <button
            onClick={loadPatients}
            className="px-4 py-3 bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors"
          >
            Refresh
          </button>
        </div>
      </div>

      {/* Patients Table */}
      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        {loading ? (
          <div className="p-12 text-center">
            <div className="inline-block animate-spin rounded-full h-12 w-12 border-b-2 border-teal-600"></div>
            <p className="mt-4 text-gray-600">Loading patients...</p>
          </div>
        ) : filteredPatients.length === 0 ? (
          <div className="p-12 text-center">
            <Users className="w-16 h-16 text-gray-300 mx-auto mb-4" />
            <h3 className="text-xl font-semibold text-gray-700 mb-2">No Patients Found</h3>
            <p className="text-gray-500 mb-6">
              {searchTerm || filterGender !== 'all' 
                ? 'Try adjusting your search or filters' 
                : 'Start by registering your first patient'}
            </p>
            {!searchTerm && filterGender === 'all' && (
              <button
                onClick={() => {
                  console.log('🟢 Register First Patient clicked!');
                  if (onAddPatient) {
                    onAddPatient();
                  } else {
                    console.error('❌ onAddPatient is undefined!');
                  }
                }}
                className="px-6 py-3 bg-teal-600 text-white rounded-lg hover:bg-teal-700"
              >
                Register First Patient
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50 border-b border-gray-200">
                <tr>
                  <th className="px-3 xl:px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">MRD / IP No.</th>
                  <th className="px-3 xl:px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Name</th>
                  <th className="px-3 xl:px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Age/Gender</th>
                  <th className="px-3 xl:px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Type</th>
                  <th className="px-3 xl:px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Category</th>
                  <th className="px-3 xl:px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Contact</th>
                  <th className="px-3 xl:px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Registration Date</th>
                  <th className="px-3 xl:px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase">Status</th>
                  <th className="px-3 xl:px-4 py-3 text-center text-xs font-semibold text-gray-600 uppercase">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {filteredPatients.map((patient) => (
                  <tr key={patient.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-3 xl:px-4 py-3">
                      <div className="space-y-1">
                        {patient.mrd_number ? (
                          <span className="block whitespace-nowrap font-mono text-sm font-semibold text-teal-700 bg-teal-50 px-2 py-0.5 rounded">
                            {patient.mrd_number}
                          </span>
                        ) : (
                          <span className="block font-mono text-xs text-gray-400">{patient.patient_number || 'N/A'}</span>
                        )}
                        {patient.ip_number && (
                          <span className="block whitespace-nowrap font-mono text-xs font-semibold text-purple-700 bg-purple-50 px-2 py-0.5 rounded">
                            {patient.ip_number}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 xl:px-4 py-3">
                      <div className="flex items-center">
                        <div className="w-10 h-10 bg-teal-100 rounded-full flex items-center justify-center mr-3">
                          <span className="text-teal-700 font-semibold text-sm">
                            {patient.first_name?.[0]}{patient.last_name?.[0]}
                          </span>
                        </div>
                        <div>
                          {(patient.patient_type === 'IP' || patient.ip_number) ? (
                            <button
                              onClick={() => { setCaseSheetPatient(patient); setShowCaseSheet(true); }}
                              className="font-semibold text-teal-700 hover:text-teal-900 hover:underline text-left"
                              title="Open IP Case Sheet"
                            >
                              {patient.first_name} {patient.middle_name} {patient.last_name}
                            </button>
                          ) : (
                            <button
                              onClick={() => { setOpCaseSheetPatient(patient); setShowOPCaseSheet(true); }}
                              className="font-semibold text-teal-700 hover:text-teal-900 hover:underline text-left"
                              title="Open OP Case Sheet"
                            >
                              {patient.first_name} {patient.middle_name} {patient.last_name}
                            </button>
                          )}
                          {patient.assigned_doctor && (
                            <p className="text-xs text-teal-600 flex items-center gap-1 mt-0.5">
                              <Stethoscope className="w-3 h-3" /> {patient.assigned_doctor}
                            </p>
                          )}
                          {patient.email && (
                            <p className="text-xs text-gray-500">{patient.email}</p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 xl:px-4 py-3">
                      <div className="text-sm">
                        <p className="text-gray-900">{patient.age ? `${patient.age} yrs` : calculateAge(patient.date_of_birth) !== 'N/A' ? `${calculateAge(patient.date_of_birth)} yrs` : 'N/A'}</p>
                        <p className="text-gray-500">{patient.gender || 'N/A'}</p>
                      </div>
                    </td>
                    <td className="px-3 xl:px-4 py-3">
                      <span className={`px-3 py-1 text-xs rounded-full font-semibold ${(patient.patient_type || 'OP') === 'IP' ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'}`}>
                        {patient.patient_type || 'OP'}
                      </span>
                      {patient.admission_status === 'pending_admission' && (
                        <span className="block mt-1 px-2 py-0.5 text-xs rounded-full font-semibold bg-orange-100 text-orange-700 text-center">
                          Pending Admission
                        </span>
                      )}
                    </td>
                    <td className="px-3 xl:px-4 py-3">
                      <select
                        value={patient.patient_category || 'General'}
                        onChange={(e) => handleCategoryChange(patient, e.target.value)}
                        title="Change patient category"
                        className={`px-2 py-1 text-xs rounded-full font-semibold border-0 cursor-pointer focus:ring-2 focus:ring-teal-500 outline-none ${patient.patient_category === 'PNC' ? 'bg-pink-100 text-pink-700' : patient.patient_category === 'Online Consultation' ? 'bg-blue-100 text-blue-700' : 'bg-gray-100 text-gray-600'}`}
                      >
                        <option value="General">General</option>
                        <option value="PNC">PNC</option>
                        <option value="Online Consultation">Online Consultation</option>
                      </select>
                    </td>
                    <td className="px-3 xl:px-4 py-3">
                      <div className="text-sm">
                        {patient.phone && (
                          <p className="text-gray-900 flex items-center">
                            <Phone className="w-3 h-3 mr-1" />
                            {patient.phone}
                          </p>
                        )}
                        {patient.alternate_phone && (
                          <p className="text-gray-500 text-xs">{patient.alternate_phone}</p>
                        )}
                      </div>
                    </td>
                    <td className="px-3 xl:px-4 py-3 text-sm text-gray-600">
                      {patient.created_at 
                        ? new Date(patient.created_at).toLocaleDateString('en-IN')
                        : patient.registration_date
                        ? new Date(patient.registration_date).toLocaleDateString('en-IN')
                        : 'N/A'
                      }
                    </td>
                    <td className="px-3 xl:px-4 py-3">
                      {patient.admission_status !== 'discharged' ? (
                        <span className="px-3 py-1 bg-green-100 text-green-700 text-xs rounded-full font-medium">
                          Active
                        </span>
                      ) : (
                        <span className="px-3 py-1 bg-gray-100 text-gray-700 text-xs rounded-full font-medium">
                          Inactive
                        </span>
                      )}
                    </td>
                    <td className="px-3 xl:px-4 py-3">
                      <div className="grid grid-cols-5 gap-1 w-max mx-auto">
                        {/* View */}
                        <button
                          onClick={() => viewPatientDetails(patient)}
                          className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                          title="View Details"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        {/* Edit */}
                        <button
                          onClick={() => { setEditingPatient(patient); setShowEditPatient(true); }}
                          className="p-1.5 text-amber-600 hover:bg-amber-50 rounded-lg transition-colors"
                          title="Edit Patient"
                        >
                          <Edit className="w-4 h-4" />
                        </button>
                        {/* Schedule Appointment */}
                        <button
                          onClick={() => openAppointmentModal(patient)}
                          className="p-1.5 text-teal-600 hover:bg-teal-50 rounded-lg transition-colors"
                          title="Schedule Appointment"
                        >
                          <CalendarPlus className="w-4 h-4" />
                        </button>
                        {/* Assign Doctor */}
                        <button
                          onClick={() => openAssignDoctorModal(patient)}
                          className="p-1.5 text-purple-600 hover:bg-purple-50 rounded-lg transition-colors"
                          title={patient.assigned_doctor ? `Doctor: ${patient.assigned_doctor}` : 'Assign Doctor'}
                        >
                          <UserRound className="w-4 h-4" />
                        </button>
                        {/* Admit Patient — pending IP admissions only */}
                        {patient.admission_status === 'pending_admission' && (
                          <button
                            onClick={() => openAdmitModal(patient)}
                            className="p-1.5 text-orange-600 hover:bg-orange-50 rounded-lg transition-colors"
                            title="Admit Patient"
                          >
                            <BedDouble className="w-4 h-4" />
                          </button>
                        )}
                        {/* Edit Expected Stay — already-admitted IP patients only */}
                        {(patient.patient_type === 'IP' || patient.ip_number) && patient.admission_status === 'admitted' && (
                          <button
                            onClick={() => openAdmitModal(patient)}
                            className="p-1.5 text-orange-600 hover:bg-orange-50 rounded-lg transition-colors"
                            title={patient.expected_stay_days != null ? `Expected stay: ${patient.expected_stay_days} day(s) — edit` : 'Set expected stay / edit admission date'}
                          >
                            <Clock className="w-4 h-4" />
                          </button>
                        )}
                        {/* IP Case Sheet — IP patients only */}
                        {(patient.patient_type === 'IP' || patient.ip_number) && (
                          <button
                            onClick={() => { setCaseSheetPatient(patient); setShowCaseSheet(true); }}
                            className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
                            title="IP Case Sheet"
                          >
                            <FileText className="w-4 h-4" />
                          </button>
                        )}
                        {/* Daily Progress — IP patients only */}
                        {(patient.patient_type === 'IP' || patient.ip_number) && (
                          <button
                            onClick={() => { setDailyProgressPatient(patient); setShowDailyProgress(true); }}
                            className="p-1.5 text-orange-600 hover:bg-orange-50 rounded-lg transition-colors"
                            title="IP Daily Progress"
                          >
                            <Activity className="w-4 h-4" />
                          </button>
                        )}
                        {/* OP Case Sheet — OP patients only */}
                        {!(patient.patient_type === 'IP' || patient.ip_number) && (
                          <button
                            onClick={() => { setOpCaseSheetPatient(patient); setShowOPCaseSheet(true); }}
                            className="p-1.5 text-cyan-600 hover:bg-cyan-50 rounded-lg transition-colors"
                            title="OP Case Sheet"
                          >
                            <BookOpen className="w-4 h-4" />
                          </button>
                        )}
                        {/* Discharge Summary */}
                        <button
                          onClick={() => openDischargeSummary(patient)}
                          className="p-1.5 text-green-600 hover:bg-green-50 rounded-lg transition-colors"
                          title="Discharge Summary"
                        >
                          <ClipboardList className="w-4 h-4" />
                        </button>
                        {/* Discharge — IP patients only, jumps to Discharge Management */}
                        {(patient.patient_type === 'IP' || patient.ip_number) && patient.admission_status !== 'discharged' && (
                          <button
                            onClick={() => window.dispatchEvent(new CustomEvent('startDischarge', { detail: patient.id }))}
                            className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            title="Discharge"
                          >
                            <LogOut className="w-4 h-4" />
                          </button>
                        )}
                        {/* Checkout — OP patients only, direct status flip (no room/mess billing to settle) */}
                        {!(patient.patient_type === 'IP' || patient.ip_number) && patient.admission_status !== 'discharged' && (
                          <button
                            onClick={() => handleOpCheckout(patient)}
                            className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            title="Checkout"
                          >
                            <LogOut className="w-4 h-4" />
                          </button>
                        )}
                        {/* Reactivate — undo an OP checkout or IP discharge made by mistake */}
                        {patient.admission_status === 'discharged' && (
                          <button
                            onClick={() => handleReactivate(patient)}
                            className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg transition-colors"
                            title="Reactivate"
                          >
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        )}
                        {/* Prescription */}
                        <button
                          onClick={() => { setPrescriptionPatient(patient); setShowPrescription(true); }}
                          className="p-1.5 text-pink-600 hover:bg-pink-50 rounded-lg transition-colors"
                          title="Prescription"
                        >
                          <Pill className="w-4 h-4" />
                        </button>
                        {/* Delete */}
                        <button
                          onClick={() => handleDelete(patient.id)}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                          title="Delete Patient"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Appointment Scheduling Modal ─────────────────────────── */}
      {showAppointmentModal && appointmentPatient && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            {/* Header */}
            <div className="sticky top-0 bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-gray-800 flex items-center gap-2">
                  <CalendarPlus className="w-6 h-6 text-teal-600" />
                  Schedule Appointment
                </h2>
                <p className="text-sm text-gray-500 mt-0.5">
                  {appointmentPatient.first_name} {appointmentPatient.last_name}
                  {appointmentPatient.mrd_number && <span className="ml-2 text-teal-600 font-mono">{appointmentPatient.mrd_number}</span>}
                </p>
              </div>
              <button onClick={() => setShowAppointmentModal(false)} className="p-2 hover:bg-gray-100 rounded-lg">
                <X className="w-5 h-5 text-gray-600" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              {/* Success state after saving */}
              {savedAppt ? (
                <div className="space-y-4">
                  <div className="bg-green-50 border border-green-200 rounded-lg p-4 flex items-start gap-3">
                    <CheckCircle className="w-6 h-6 text-green-600 mt-0.5 shrink-0" />
                    <div>
                      <p className="font-semibold text-green-800">Appointment saved successfully!</p>
                      <p className="text-sm text-green-700 mt-1">
                        {savedAppt.appointment_type} with {doctorWithDesignation(doctors, savedAppt.doctor_name) || savedAppt.doctor_name} on{' '}
                        {formatDateOnly(savedAppt.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} at {savedAppt.time}
                      </p>
                      {apptReactivated && (
                        <p className="text-sm text-green-700 mt-1 flex items-center gap-1">
                          <RotateCcw className="w-3.5 h-3.5" /> Patient was Inactive — moved back to Active.
                        </p>
                      )}
                    </div>
                  </div>

                  {/* WhatsApp status — one row per requested recipient */}
                  <div className="space-y-2">
                    {[
                      { key: 'patient', requested: apptForm.send_whatsapp_patient, label: `WhatsApp to patient (${appointmentPatient.phone || 'no phone'})` },
                      { key: 'doctor', requested: apptForm.send_whatsapp_doctor, label: `WhatsApp to ${withDrPrefix(savedAppt.doctor_name)} (${savedAppt.doctor_phone || 'no phone'})` },
                    ].filter(row => row.requested).map(row => {
                      const status = apptWAStatus[row.key];
                      const msg = apptWAMessages[row.key];
                      const tone = status === 'sent' ? 'bg-green-50 text-green-700' : status === 'failed' ? 'bg-red-50 text-red-700' : 'bg-gray-50 text-gray-600';
                      return (
                        <div key={row.key} className={`flex items-center justify-between gap-3 px-4 py-2 rounded-lg text-sm ${tone}`}>
                          <span className="flex items-center gap-2 min-w-0">
                            {status === 'sent' ? <CheckCircle className="w-4 h-4 shrink-0" /> : status === 'failed' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <MessageSquare className="w-4 h-4 shrink-0" />}
                            <span className="truncate">
                              {row.label}: {status === 'sent' ? 'Sent' : msg ? 'Ready to send' : 'No phone number'}
                            </span>
                          </span>
                          {msg && status !== 'sent' && (
                            <button
                              onClick={() => setWaDialog({ key: row.key, ...msg })}
                              className="shrink-0 px-3 py-1 bg-green-600 text-white rounded-md hover:bg-green-700 text-xs font-medium"
                            >
                              {whatsappApiEnabled ? 'Send WhatsApp' : 'Open WhatsApp'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex justify-end gap-3 pt-2">
                    <button
                      onClick={() => { setSavedAppt(null); setApptWAStatus({ patient: null, doctor: null }); setApptWAMessages({ patient: null, doctor: null }); }}
                      className="px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700"
                    >
                      Schedule Another
                    </button>
                    <button
                      onClick={() => setShowAppointmentModal(false)}
                      className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300"
                    >
                      Close
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Appointment Type */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">Appointment Type</label>
                    <select
                      value={apptForm.appointment_type}
                      onChange={e => setApptForm(f => ({ ...f, appointment_type: e.target.value, duration_minutes: defaultDurationFor(e.target.value) }))}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none"
                    >
                      <option>Consultation</option>
                      <option>Ayurvedic Therapy</option>
                      <option>Follow Up</option>
                      <option>PNC</option>
                      {appointmentPatient.patient_type === 'IP' && <option value="IP">IP stay</option>}
                    </select>
                  </div>

                  {/* Doctor Selection */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      <Stethoscope className="w-4 h-4 inline mr-1" />
                      Attending Doctor / Therapist
                    </label>
                    <select
                      value={apptForm.doctor_id}
                      onChange={e => handleDoctorChange(e.target.value)}
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none mb-2"
                    >
                      <option value="">-- Select from staff --</option>
                      {doctors.map(d => (
                        <option key={d.id} value={d.id}>
                          {d.name} — {d.designation || ''}
                        </option>
                      ))}
                      <option value="__manual__">+ Enter manually</option>
                    </select>

                    {/* Manual name + phone entry */}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <input
                          type="text"
                          placeholder="Doctor / Therapist name"
                          value={apptForm.doctor_name}
                          onChange={e => setApptForm(f => ({ ...f, doctor_name: e.target.value }))}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none text-sm"
                        />
                      </div>
                      <div>
                        <input
                          type="tel"
                          placeholder="Doctor mobile (for WhatsApp)"
                          value={apptForm.doctor_phone}
                          onChange={e => setApptForm(f => ({ ...f, doctor_phone: e.target.value }))}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none text-sm"
                        />
                      </div>
                    </div>
                  </div>

                  <LeaveWarning warnings={leave.warningsFor([{ date: apptForm.date, doctorId: apptForm.doctor_id, doctorName: apptForm.doctor_name }])} />

                  {/* Called-in Date & Time */}
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        <Phone className="w-4 h-4 inline mr-1" />Called-in Date
                      </label>
                      <input
                        type="date"
                        value={apptForm.called_in_date}
                        onChange={e => setApptForm(f => ({ ...f, called_in_date: e.target.value }))}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        <Clock className="w-4 h-4 inline mr-1" />Called-in Time
                      </label>
                      <input
                        type="time"
                        value={apptForm.called_in_time}
                        onChange={e => setApptForm(f => ({ ...f, called_in_time: e.target.value }))}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none"
                      />
                    </div>
                  </div>

                  {/* Date & Time */}
                  <div className={`grid gap-4 ${isStay ? 'grid-cols-2' : 'grid-cols-3'}`}>
                    <div className="col-span-1">
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        <Calendar className="w-4 h-4 inline mr-1" />{isStay ? 'From Date' : 'Date'}
                      </label>
                      <input
                        type="date"
                        value={apptForm.date}
                        min={new Date().toISOString().split('T')[0]}
                        onChange={e => setApptForm(f => ({ ...f, date: e.target.value }))}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none"
                      />
                    </div>
                    {isStay && (
                      <div>
                        <label className="block text-sm font-medium text-gray-700 mb-2">
                          <Calendar className="w-4 h-4 inline mr-1" />To Date
                        </label>
                        <input
                          type="date"
                          aria-label="To Date"
                          value={apptForm.end_date}
                          min={apptForm.date || todayLocalDateStr()}
                          onChange={e => setApptForm(f => ({ ...f, end_date: e.target.value }))}
                          className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none"
                        />
                        {stayDays(apptForm.date, apptForm.end_date) > 0 && (
                          <p className="text-xs text-gray-600 mt-1">{stayDays(apptForm.date, apptForm.end_date)} day stay</p>
                        )}
                      </div>
                    )}
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        <Clock className="w-4 h-4 inline mr-1" />Time
                      </label>
                      <input
                        type="time"
                        value={apptForm.time}
                        onChange={e => setApptForm(f => ({ ...f, time: e.target.value }))}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">Duration</label>
                      <select
                        value={apptForm.duration_minutes}
                        onChange={e => setApptForm(f => ({ ...f, duration_minutes: Number(e.target.value) }))}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none"
                      >
                        {DURATION_OPTIONS.map(m => <option key={m} value={m}>{fmtSpan(m)}</option>)}
                      </select>
                    </div>
                  </div>

                  {/* Therapy session slots */}
                  {isTherapyType(apptForm.appointment_type) && (
                    <div className="grid grid-cols-5 gap-1">
                      {THERAPY_SLOT_STARTS.map(start => (
                        <button
                          key={start}
                          type="button"
                          aria-pressed={apptForm.time === clockValue(start)}
                          onClick={() => setApptForm(f => ({ ...f, time: clockValue(start) }))}
                          className={`text-xs rounded border px-1 py-1 ${apptForm.time === clockValue(start) ? 'bg-teal-600 border-teal-600 text-white' : 'border-gray-300 text-gray-700 hover:bg-teal-50'}`}
                        >
                          {fmtClock(start)}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Room (IP patients only) */}
                  {appointmentPatient.patient_type === 'IP' && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        <BedDouble className="w-4 h-4 inline mr-1" />Room Number
                      </label>
                      <select
                        value={apptForm.room_number && apptForm.room_type ? `${apptForm.room_number}|${apptForm.room_type}` : ''}
                        onChange={e => {
                          const { number, type } = parseRoomBookingKey(e.target.value);
                          setApptForm(f => ({ ...f, room_number: number, room_type: type }));
                        }}
                        className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none"
                      >
                        <option value="">-- Select Room --</option>
                        {ROOM_BOOKING_OPTIONS.filter(o => !apptOccupiedRooms.has(o.number) || o.number === apptForm.room_number).map(o => (
                          <option key={o.key} value={o.key}>Room {o.number} ({o.type} — ₹{o.rate}/day)</option>
                        ))}
                      </select>
                      {ROOMS.every(r => apptOccupiedRooms.has(r.number) && r.number !== apptForm.room_number) && (
                        <p className="text-xs text-red-600 mt-1">{isStay ? 'No room is free for these dates.' : 'All rooms are currently occupied.'}</p>
                      )}
                    </div>
                  )}

                  {/* Notes */}
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">Notes / Instructions</label>
                    <textarea
                      rows={3}
                      value={apptForm.notes}
                      onChange={e => setApptForm(f => ({ ...f, notes: e.target.value }))}
                      placeholder="e.g. Bring previous reports, fasting required, specific treatment details..."
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none text-sm resize-none"
                    />
                  </div>

                  {/* WhatsApp Options */}
                  <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 space-y-3">
                    <p className="text-sm font-semibold text-blue-800 flex items-center gap-2">
                      <MessageSquare className="w-4 h-4" />
                      WhatsApp Notifications
                    </p>
                    <label className="flex items-center gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={apptForm.send_whatsapp_patient}
                        onChange={e => setApptForm(f => ({ ...f, send_whatsapp_patient: e.target.checked }))}
                        className="w-4 h-4 accent-teal-600"
                      />
                      <span className="text-sm text-gray-700">
                        Send WhatsApp to patient
                        <span className="text-gray-400 ml-1">({appointmentPatient.phone || 'no phone on file'})</span>
                      </span>
                    </label>
                    <label className="flex items-center gap-3 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={apptForm.send_whatsapp_doctor}
                        onChange={e => setApptForm(f => ({ ...f, send_whatsapp_doctor: e.target.checked }))}
                        className="w-4 h-4 accent-teal-600"
                      />
                      <span className="text-sm text-gray-700">
                        Send WhatsApp to doctor
                        <span className="text-gray-400 ml-1">{apptForm.doctor_phone ? `(${apptForm.doctor_phone})` : '(enter doctor phone above)'}</span>
                      </span>
                    </label>
                  </div>

                  {/* Actions */}
                  <div className="flex justify-end gap-3 pt-1">
                    <button
                      onClick={() => setShowAppointmentModal(false)}
                      className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300"
                    >
                      Cancel
                    </button>
                    <button
                      onClick={handleSaveAppointment}
                      disabled={apptSaving}
                      className="px-6 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-60 flex items-center gap-2"
                    >
                      {apptSaving ? (
                        <><span className="inline-block w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />Saving...</>
                      ) : (
                        <><Send className="w-4 h-4" />Save &amp; Send WhatsApp</>
                      )}
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Assign Doctor Modal */}
      {showAssignDoctor && assignDoctorPatient && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full">
            <div className="border-b border-gray-200 px-6 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-gray-800">Assign Doctor</h2>
                <p className="text-sm text-gray-500 mt-0.5">
                  {assignDoctorPatient.first_name} {assignDoctorPatient.last_name}
                  {assignDoctorPatient.mrd_number && <span className="ml-2 text-teal-600 font-mono">{assignDoctorPatient.mrd_number}</span>}
                </p>
              </div>
              <button onClick={() => setShowAssignDoctor(false)} className="p-2 hover:bg-gray-100 rounded-lg">
                <X className="w-5 h-5 text-gray-600" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  <Stethoscope className="w-4 h-4 inline mr-1" />
                  Doctor / Therapist
                </label>
                <select
                  value={doctors.some(d => d.name === assignDoctorName) ? assignDoctorName : ''}
                  onChange={e => setAssignDoctorName(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none mb-2"
                >
                  <option value="">-- Select from staff --</option>
                  {doctors.map(d => (
                    <option key={d.id} value={d.name}>
                      {d.name} — {d.designation || ''}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  placeholder="Or type a doctor name manually"
                  value={assignDoctorName}
                  onChange={e => setAssignDoctorName(e.target.value)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none text-sm"
                />
              </div>

              <div className="flex justify-end gap-3 pt-1">
                <button
                  onClick={() => setShowAssignDoctor(false)}
                  className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveAssignDoctor}
                  disabled={assignDoctorSaving}
                  className="px-6 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-60"
                >
                  {assignDoctorSaving ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Admit / Edit Expected Stay Modal ── */}
      {showAdmitModal && admitPatientTarget && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-md w-full">
            <div className="border-b border-gray-200 px-6 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-gray-800">
                  {admitPatientTarget.admission_status === 'pending_admission' ? 'Admit Patient' : 'Edit Admission / Expected Stay'}
                </h2>
                <p className="text-sm text-gray-500 mt-0.5">
                  {admitPatientTarget.first_name} {admitPatientTarget.last_name}
                  {admitPatientTarget.mrd_number && <span className="ml-2 text-teal-600 font-mono">{admitPatientTarget.mrd_number}</span>}
                </p>
              </div>
              <button onClick={() => setShowAdmitModal(false)} className="p-2 hover:bg-gray-100 rounded-lg">
                <X className="w-5 h-5 text-gray-600" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Admission Date</label>
                <input
                  type="date"
                  value={admitForm.admission_date}
                  onChange={e => setAdmitForm(f => ({ ...f, admission_date: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Expected Stay (Days)</label>
                <input
                  type="number"
                  min="1"
                  placeholder="Optional — e.g. 5"
                  value={admitForm.expected_stay_days}
                  onChange={e => setAdmitForm(f => ({ ...f, expected_stay_days: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none"
                />
                <p className="text-xs text-gray-500 mt-1">
                  Drives the live Checkout Date shown on the Dashboard. Leave blank if not yet known — you can set or adjust it any time.
                </p>
              </div>
              {admitForm.admission_date && admitForm.expected_stay_days !== '' && (
                <div className="p-3 bg-teal-50 border border-teal-200 rounded-lg text-sm text-teal-800">
                  Expected checkout: <span className="font-semibold">{formatDateOnly(addDaysToDateString(admitForm.admission_date, Number(admitForm.expected_stay_days)))}</span>
                </div>
              )}

              <div className="flex justify-end gap-3 pt-1">
                <button
                  onClick={() => setShowAdmitModal(false)}
                  className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300"
                >
                  Cancel
                </button>
                <button
                  onClick={handleSaveAdmit}
                  disabled={admitSaving}
                  className="px-6 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-60"
                >
                  {admitSaving ? 'Saving...' : admitPatientTarget.admission_status === 'pending_admission' ? 'Admit' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Patient Details Modal */}
      {showDetails && selectedPatient && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="sticky top-0 bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-2xl font-bold text-gray-800">Patient Details</h2>
                <p className="text-sm text-gray-600 mt-1">MRD: {selectedPatient.mrd_number || selectedPatient.patient_number}</p>
              </div>
              <button
                onClick={() => setShowDetails(false)}
                className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
              >
                <X className="w-6 h-6 text-gray-600" />
              </button>
            </div>

            {/* Modal Content */}
            <div className="p-6 space-y-6">
              {/* Personal Information */}
              <div className="bg-gray-50 rounded-lg p-4">
                <h3 className="font-bold text-gray-800 mb-3 flex items-center">
                  <Users className="w-5 h-5 mr-2 text-teal-600" />
                  Personal Information
                </h3>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-gray-600">Full Name</p>
                    <p className="font-semibold text-gray-900">
                      {selectedPatient.first_name} {selectedPatient.middle_name} {selectedPatient.last_name}
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-600">Gender</p>
                    <p className="font-semibold text-gray-900">{selectedPatient.gender || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-gray-600">Date of Birth</p>
                    <p className="font-semibold text-gray-900">
                      {selectedPatient.date_of_birth 
                        ? new Date(selectedPatient.date_of_birth).toLocaleDateString('en-IN')
                        : 'N/A'}
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-600">Age</p>
                    <p className="font-semibold text-gray-900">
                      {(() => {
                        const age = selectedPatient.age || calculateAge(selectedPatient.date_of_birth);
                        return age === 'N/A' ? 'N/A' : `${age} years`;
                      })()}
                    </p>
                  </div>
                  <div>
                    <p className="text-gray-600">Blood Group</p>
                    <p className="font-semibold text-gray-900">{selectedPatient.blood_group || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-gray-600">Marital Status</p>
                    <p className="font-semibold text-gray-900">{selectedPatient.marital_status || 'N/A'}</p>
                  </div>
                </div>
              </div>

              {/* Contact Information */}
              <div className="bg-gray-50 rounded-lg p-4">
                <h3 className="font-bold text-gray-800 mb-3 flex items-center">
                  <Phone className="w-5 h-5 mr-2 text-teal-600" />
                  Contact Information
                </h3>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  <div>
                    <p className="text-gray-600">Primary Phone</p>
                    <p className="font-semibold text-gray-900">{selectedPatient.phone || 'N/A'}</p>
                  </div>
                  <div>
                    <p className="text-gray-600">Alternate Phone</p>
                    <p className="font-semibold text-gray-900">{selectedPatient.alternate_phone || 'N/A'}</p>
                  </div>
                  <div className="col-span-2">
                    <p className="text-gray-600">Email</p>
                    <p className="font-semibold text-gray-900">{selectedPatient.email || 'N/A'}</p>
                  </div>
                  <div className="col-span-2">
                    <p className="text-gray-600">Address</p>
                    <p className="font-semibold text-gray-900">
                      {selectedPatient.address || 'N/A'}
                      {selectedPatient.city && `, ${selectedPatient.city}`}
                      {selectedPatient.state && `, ${selectedPatient.state}`}
                      {selectedPatient.pincode && ` - ${selectedPatient.pincode}`}
                    </p>
                  </div>
                </div>
              </div>

              {/* Visit History */}
              <div className="bg-gray-50 rounded-lg p-4">
                <h3 className="font-bold text-gray-800 mb-3 flex items-center">
                  <Clock className="w-5 h-5 mr-2 text-teal-600" />
                  Visit History
                </h3>
                {visitHistoryLoading ? (
                  <p className="text-sm text-gray-500">Loading…</p>
                ) : visitHistory.length === 0 ? (
                  <p className="text-sm text-gray-500">No appointments recorded for this patient yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-gray-500">
                          <th className="pb-2 pr-4 font-medium">Date</th>
                          <th className="pb-2 pr-4 font-medium">Time</th>
                          <th className="pb-2 pr-4 font-medium">Type</th>
                          <th className="pb-2 pr-4 font-medium">Doctor</th>
                          <th className="pb-2 font-medium">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200">
                        {visitHistory.map(v => (
                          <tr key={v.id}>
                            <td className="py-2 pr-4 text-gray-900">{v.date ? formatDateOnly(v.date) : '-'}</td>
                            <td className="py-2 pr-4 text-gray-700">{v.time || '-'}</td>
                            <td className="py-2 pr-4 text-gray-700">{v.type || '-'}</td>
                            <td className="py-2 pr-4 text-gray-700">{v.doctorName || '-'}</td>
                            <td className="py-2">
                              <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                                v.status === 'checked_in'
                                  ? 'bg-green-100 text-green-800'
                                  : v.status === 'cancelled'
                                    ? 'bg-red-100 text-red-700'
                                    : 'bg-gray-200 text-gray-700'
                              }`}>
                                {v.status === 'checked_in' ? '✓ Checked In'
                                  : v.status === 'in-progress' ? 'In Progress'
                                  : v.status === 'cancelled' ? 'Cancelled'
                                  : 'Scheduled'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Medical Information */}
              {(selectedPatient.allergies || selectedPatient.chronic_conditions || selectedPatient.current_medications) && (
                <div className="bg-gray-50 rounded-lg p-4">
                  <h3 className="font-bold text-gray-800 mb-3 flex items-center">
                    <Activity className="w-5 h-5 mr-2 text-teal-600" />
                    Medical Information
                  </h3>
                  <div className="space-y-3 text-sm">
                    {selectedPatient.allergies && (
                      <div>
                        <p className="text-gray-600">Allergies</p>
                        <p className="font-semibold text-gray-900">{selectedPatient.allergies}</p>
                      </div>
                    )}
                    {selectedPatient.chronic_conditions && (
                      <div>
                        <p className="text-gray-600">Chronic Conditions</p>
                        <p className="font-semibold text-gray-900">{selectedPatient.chronic_conditions}</p>
                      </div>
                    )}
                    {selectedPatient.current_medications && (
                      <div>
                        <p className="text-gray-600">Current Medications</p>
                        <p className="font-semibold text-gray-900">{selectedPatient.current_medications}</p>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Emergency Contact */}
              {selectedPatient.emergency_contact_name && (
                <div className="bg-gray-50 rounded-lg p-4">
                  <h3 className="font-bold text-gray-800 mb-3 flex items-center">
                    <Phone className="w-5 h-5 mr-2 text-red-600" />
                    Emergency Contact
                  </h3>
                  <div className="grid grid-cols-2 gap-4 text-sm">
                    <div>
                      <p className="text-gray-600">Name</p>
                      <p className="font-semibold text-gray-900">{selectedPatient.emergency_contact_name}</p>
                    </div>
                    <div>
                      <p className="text-gray-600">Relation</p>
                      <p className="font-semibold text-gray-900">{selectedPatient.emergency_contact_relation || 'N/A'}</p>
                    </div>
                    <div className="col-span-2">
                      <p className="text-gray-600">Phone</p>
                      <p className="font-semibold text-gray-900">{selectedPatient.emergency_contact_phone || 'N/A'}</p>
                    </div>
                  </div>
                </div>
              )}

              {/* Notes */}
              {selectedPatient.notes && (
                <div className="bg-gray-50 rounded-lg p-4">
                  <h3 className="font-bold text-gray-800 mb-3 flex items-center">
                    <FileText className="w-5 h-5 mr-2 text-teal-600" />
                    Notes
                  </h3>
                  <p className="text-sm text-gray-900">{selectedPatient.notes}</p>
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="sticky bottom-0 bg-gray-50 border-t border-gray-200 px-6 py-4 flex items-center justify-end space-x-3">
              <button
                onClick={() => setShowDetails(false)}
                className="px-4 py-2 bg-gray-200 text-gray-700 rounded-lg hover:bg-gray-300 transition-colors"
              >
                Close
              </button>
              <button
                onClick={() => alert('Print functionality coming soon!')}
                className="px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 transition-colors flex items-center space-x-2"
              >
                <Download className="w-4 h-4" />
                <span>Export</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Discharge Summary Modal ── */}
      {showDischargeSummary && dischargeSummaryPatient && (
        <DischargeSummaryModal
          patient={dischargeSummaryPatient}
          existingSummary={dischargeSummaryExisting}
          onClose={() => { setShowDischargeSummary(false); setDischargeSummaryPatient(null); setDischargeSummaryExisting(null); }}
          onSave={() => {
            // Saving now also discharges the patient (admission_status) —
            // patients here come from a one-time fetch, not a live listener,
            // so patch local state right away instead of waiting for the
            // next full reload to move them into Inactive/Discharged.
            const patientId = dischargeSummaryPatient?.id || dischargeSummaryPatient?.firebaseId;
            if (patientId) {
              setPatients(prev => prev.map(p => (p.id || p.firebaseId) === patientId ? { ...p, admission_status: 'discharged' } : p));
            }
            setShowDischargeSummary(false);
            setDischargeSummaryPatient(null);
            setDischargeSummaryExisting(null);
          }}
          onViewCaseSheet={() => {
            const p = dischargeSummaryPatient;
            setShowDischargeSummary(false); setDischargeSummaryPatient(null); setDischargeSummaryExisting(null);
            setCaseSheetPatient(p); setShowCaseSheet(true);
          }}
        />
      )}

      {/* ── IP Daily Progress Modal ── */}
      {showDailyProgress && dailyProgressPatient && (
        <IPDailyProgressModal
          patient={dailyProgressPatient}
          onClose={() => { setShowDailyProgress(false); setDailyProgressPatient(null); }}
        />
      )}

      {/* ── IP Case Sheet Modal ── */}
      {showCaseSheet && caseSheetPatient && (
        <IPCaseSheetModal
          patient={caseSheetPatient}
          onClose={() => { setShowCaseSheet(false); setCaseSheetPatient(null); }}
          onViewDischargeSummary={async () => {
            const p = caseSheetPatient;
            setShowCaseSheet(false); setCaseSheetPatient(null);
            await openDischargeSummary(p);
          }}
        />
      )}

      {/* ── OP Case Sheet Modal ── */}
      {showOPCaseSheet && opCaseSheetPatient && (
        <OPCaseSheetModal
          patient={opCaseSheetPatient}
          onClose={() => { setShowOPCaseSheet(false); setOpCaseSheetPatient(null); }}
        />
      )}

      {/* ── Prescription Modal ── */}
      {showPrescription && prescriptionPatient && (
        <PrescriptionModal
          patient={prescriptionPatient}
          onClose={() => { setShowPrescription(false); setPrescriptionPatient(null); }}
        />
      )}

      {/* ── Edit Patient Modal ── */}
      {showEditPatient && editingPatient && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 overflow-y-auto">
          <PatientRegistrationNew
            patient={editingPatient}
            onClose={() => { setShowEditPatient(false); setEditingPatient(null); }}
            onSuccess={() => { setShowEditPatient(false); setEditingPatient(null); loadPatients(); }}
          />
        </div>
      )}

      {/* ── Returning Patient Check-In: full edit form ── */}
      {returningCheckInPatient && (
        <div className="fixed inset-0 bg-black bg-opacity-50 z-50 overflow-y-auto">
          <PatientRegistrationNew
            patient={returningCheckInPatient}
            returningCheckIn
            onClose={() => { setReturningCheckInPatient(null); loadPatients(); }}
            onSuccess={() => { setReturningCheckInPatient(null); loadPatients(); }}
          />
        </div>
      )}

      {/* ── Returning Patient Check-In Modal ── */}
      {showReturningPatient && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto">
            <div className="sticky top-0 bg-white border-b border-gray-200 px-6 py-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                  <RotateCcw className="w-5 h-5 text-teal-600" />
                  Returning Patient Check-In
                </h2>
                <p className="text-sm text-gray-500 mt-0.5">Find a patient by name and phone, then check them back in.</p>
              </div>
              <button onClick={closeReturningPatientModal} className="p-2 hover:bg-gray-100 rounded-lg">
                <X className="w-5 h-5 text-gray-600" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Name</label>
                  <input
                    type="text"
                    autoFocus
                    value={returningName}
                    onChange={e => setReturningName(e.target.value)}
                    placeholder="Patient name"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Cell Phone</label>
                  <input
                    type="tel"
                    value={returningPhone}
                    onChange={e => setReturningPhone(e.target.value)}
                    placeholder="Phone number"
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 outline-none"
                  />
                </div>
              </div>

              <div className="space-y-2 max-h-80 overflow-y-auto">
                {!returningName.trim() && !returningPhone.trim() ? (
                  <p className="text-sm text-gray-500 text-center py-6">Enter a name and/or phone number to search.</p>
                ) : returningPatientMatches.length === 0 ? (
                  <p className="text-sm text-gray-500 text-center py-6">No matching patients found.</p>
                ) : (
                  returningPatientMatches.map(p => {
                    const isDischarged = p.admission_status === 'discharged';
                    return (
                      <div key={p.id} className="flex items-center justify-between border border-gray-200 rounded-lg px-4 py-3">
                        <div>
                          <p className="font-semibold text-gray-900">{p.first_name} {p.last_name}</p>
                          <p className="text-xs text-gray-500">
                            {p.phone || 'No phone'}{p.mrd_number && ` · ${p.mrd_number}`}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 text-xs rounded-full font-medium ${isDischarged ? 'bg-gray-100 text-gray-700' : 'bg-green-100 text-green-700'}`}>
                            {isDischarged ? 'Inactive' : 'Active'}
                          </span>
                          {isDischarged ? (
                            <button
                              onClick={() => openReturningCheckIn(p)}
                              className="px-3 py-1.5 bg-teal-600 text-white text-xs font-medium rounded-lg hover:bg-teal-700"
                            >
                              Check In
                            </button>
                          ) : (
                            <button
                              onClick={() => { closeReturningPatientModal(); viewPatientDetails(p); }}
                              className="px-3 py-1.5 bg-gray-100 text-gray-700 text-xs font-medium rounded-lg hover:bg-gray-200"
                            >
                              View
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {waDialog && (
        <WhatsAppSendDialog
          phone={waDialog.phone}
          template={waDialog.template}
          chatMessage={waDialog.chatMessage}
          onClose={() => setWaDialog(null)}
          onSent={() => setApptWAStatus(prev => ({ ...prev, [waDialog.key]: 'sent' }))}
        />
      )}
    </div>
  );
};

export default PatientPortal;
