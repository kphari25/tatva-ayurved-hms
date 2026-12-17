// Vercel Cron job — every morning at 7:00 AM India time, sends each doctor a
// WhatsApp message with their appointments for the day (template
// doctor_daily_schedule). A doctor with nothing booked gets no message.
//
// Vercel calls this with "Authorization: Bearer <CRON_SECRET>"; anything else is
// refused. Setup (Vercel project settings, never VITE_-prefixed):
//   CRON_SECRET                          any long random string
//   WHATSAPP_DOCTOR_SCHEDULE_ENABLED     "true" once doctor_daily_schedule is approved in WhatsApp Manager
//   FIREBASE_SERVICE_ACCOUNT, WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID   (already set)
//
// Add ?dry=1 (with the same Authorization header) to see the messages without
// sending anything. Each doctor is messaged at most once per date, even if the
// job runs twice (a record is kept in doctor_schedule_log).

import crypto from 'node:crypto';
import { getAdminDb } from './_lib/firebaseAdminDb.js';
import { sendTemplateMessage } from './_lib/whatsappSend.js';
import { buildDoctorsList } from '../src/lib/doctorList.js';
import { buildDoctorDailyTemplate } from '../src/lib/doctorSchedule.js';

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
  if (!dry && process.env.WHATSAPP_DOCTOR_SCHEDULE_ENABLED !== 'true') {
    res.status(200).json({ success: true, skipped: 'WHATSAPP_DOCTOR_SCHEDULE_ENABLED is not "true".' });
    return;
  }

  // One appointment per line needs the doctor_daily_schedule_2/4/6/8/12 templates approved
  // (see DAILY_LIST_SIZES); until WHATSAPP_DOCTOR_SCHEDULE_LIST=true the single-line
  // doctor_daily_schedule is used.
  const perLine = process.env.WHATSAPP_DOCTOR_SCHEDULE_LIST === 'true';

  try {
    const db = getAdminDb();
    const date = todayInIndia();
    const [hrSnap, usersSnap, apptSnap] = await Promise.all([
      db.collection('hr_employees').get(),
      db.collection('users').where('role', '==', 'doctor').get(),
      db.collection('appointments').where('date', '==', date).get(),
    ]);
    const doctors = buildDoctorsList(
      hrSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      usersSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    );
    const appointments = apptSnap.docs.map((d) => ({ id: d.id, ...d.data() }));

    const results = [];
    for (const doctor of doctors) {
      const template = buildDoctorDailyTemplate(doctor, date, appointments, { perLine });
      if (!template) continue;
      if (dry) {
        results.push({ doctor: doctor.name, status: 'dry run', appointments: template.count, params: template.params });
        continue;
      }
      if (!doctor.phone) {
        results.push({ doctor: doctor.name, status: 'not sent', reason: 'no phone number on file' });
        continue;
      }
      // create() fails if the record exists, so a second run the same day skips this doctor.
      const log = db.collection('doctor_schedule_log').doc(`${date}_${doctor.id}`);
      try {
        await log.create({ date, doctor: doctor.name, appointments: template.count, createdAt: new Date().toISOString() });
      } catch {
        results.push({ doctor: doctor.name, status: 'skipped', reason: 'already sent today' });
        continue;
      }
      const sent = await sendTemplateMessage(doctor.phone, template);
      if (sent.success) {
        results.push({ doctor: doctor.name, status: 'sent', appointments: template.count });
      } else {
        await log.delete().catch(() => {}); // let a retry send it
        results.push({ doctor: doctor.name, status: 'failed', reason: sent.error });
      }
    }
    res.status(200).json({ success: true, date, results });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
}
