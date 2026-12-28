// Vercel Cron job — every morning at 7:00 AM India time, sends each doctor and
// therapist a WhatsApp message with their appointments for the day (template
// doctor_daily_schedule). Anyone with nothing booked gets no message.
//
// Vercel calls this with "Authorization: Bearer <CRON_SECRET>"; anything else is
// refused. Setup (Vercel project settings, never VITE_-prefixed):
//   CRON_SECRET                          any long random string
//   WHATSAPP_DOCTOR_SCHEDULE_ENABLED     "true" once doctor_daily_schedule is approved in WhatsApp Manager
//   WHATSAPP_THERAPIST_SCHEDULE_ENABLED  "true" to send therapists theirs too
//   FIREBASE_SERVICE_ACCOUNT, WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID   (already set)
//
// Add ?dry=1 (with the same Authorization header) to see the messages without
// sending anything. Each person is messaged at most once per date, even if the
// job runs twice (a record is kept in doctor_schedule_log).

import crypto from 'node:crypto';
import { getAdminDb } from './_lib/firebaseAdminDb.js';
import { sendTemplateMessage } from './_lib/whatsappSend.js';
import { buildDoctorsList } from '../src/lib/doctorList.js';
import { buildDoctorDailyTemplate } from '../src/lib/doctorSchedule.js';
import { buildTherapistDailyTemplate, therapistContacts } from '../src/lib/therapistSchedule.js';

// Today's date in India (the clinic's clock), whatever time zone the server is in.
const todayInIndia = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

const sameSecret = (given, expected) => {
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(expected));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    res.status(500).json({ success: false, error: 'CRON_SECRET is not set on the server.' });
    return;
  }
  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!sameSecret(bearer, secret)) {
    res.status(401).json({ success: false, error: 'Not authorized.' });
    return;
  }

  const dry = req.query?.dry === '1';
  const toDoctors = dry || process.env.WHATSAPP_DOCTOR_SCHEDULE_ENABLED === 'true';
  const toTherapists = dry || process.env.WHATSAPP_THERAPIST_SCHEDULE_ENABLED === 'true';
  if (!toDoctors && !toTherapists) {
    res.status(200).json({ success: true, skipped: 'Neither WHATSAPP_DOCTOR_SCHEDULE_ENABLED nor WHATSAPP_THERAPIST_SCHEDULE_ENABLED is "true".' });
    return;
  }

  // One appointment per line needs the doctor_daily_schedule_3/6/9/12 templates approved
  // (see DAILY_LIST_SIZES); until WHATSAPP_DOCTOR_SCHEDULE_LIST=true the single-line
  // doctor_daily_schedule is used.
  const perLine = process.env.WHATSAPP_DOCTOR_SCHEDULE_LIST === 'true';

  try {
    const db = getAdminDb();
    const date = todayInIndia();
    const [hrSnap, usersSnap, apptSnap] = await Promise.all([
      db.collection('hr_employees').get(),
      db.collection('users').where('role', 'in', ['doctor', 'therapist']).get(),
      db.collection('appointments').where('date', '==', date).get(),
    ]);
    const hrRows = hrSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const users = usersSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const doctors = buildDoctorsList(hrRows, users.filter((u) => u.role === 'doctor'));
    const therapists = therapistContacts(users.filter((u) => u.role === 'therapist'), hrRows);
    const appointments = apptSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const recipients = [
      ...(toDoctors ? doctors.map((d) => ({
        label: { doctor: d.name }, phone: d.phone, logId: `${date}_${d.id}`,
        template: buildDoctorDailyTemplate(d, date, appointments, { perLine }),
      })) : []),
      ...(toTherapists ? therapists.map((t) => ({
        label: { therapist: t.name }, phone: t.phone, logId: `${date}_therapist_${t.id}`,
        template: buildTherapistDailyTemplate(t, date, appointments, { perLine }),
      })) : []),
    ];

    const results = [];
    for (const { label, phone, logId, template } of recipients) {
      if (!template) continue;
      if (dry) {
        results.push({ ...label, status: 'dry run', appointments: template.count, params: template.params });
        continue;
      }
      if (!phone) {
        results.push({ ...label, status: 'not sent', reason: 'no phone number on file' });
        continue;
      }
      // create() fails if the record exists, so a second run the same day skips this person.
      const log = db.collection('doctor_schedule_log').doc(logId);
      try {
        await log.create({ date, ...label, appointments: template.count, createdAt: new Date().toISOString() });
      } catch {
        results.push({ ...label, status: 'skipped', reason: 'already sent today' });
        continue;
      }
      const sent = await sendTemplateMessage(phone, template);
      if (sent.success) {
        results.push({ ...label, status: 'sent', appointments: template.count });
      } else {
        await log.delete().catch(() => {}); // let a retry send it
        results.push({ ...label, status: 'failed', reason: sent.error });
      }
    }
    res.status(200).json({ success: true, date, results });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
}
