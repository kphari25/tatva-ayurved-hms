// Tells a doctor on WhatsApp when an appointment is added to their schedule or
// moved, using the doctor_schedule_update template (see doctorSchedule.js).
import { doctorNotices, buildDoctorUpdateTemplate } from './doctorSchedule';
import { sendTemplate, doctorScheduleEnabled } from './whatsapp';
import { withDrPrefix } from './formatDoctorName';
import { normalizeDocName } from './doctorList';

const findDoctor = (doctors, wanted) =>
  doctors.find(d => wanted.id && d.id === wanted.id)
  || doctors.find(d => normalizeDocName(d.name) === normalizeDocName(wanted.name));

// Sends whatever notices an edit calls for. Returns a short message about anything
// that could not be sent (no phone number, WhatsApp error), or '' when all went out
// or nothing was needed. Never throws — saving the appointment must not depend on it.
export const notifyDoctorsOfChange = async ({ before, after, doctors, today }) => {
  if (!doctorScheduleEnabled) return '';
  const problems = [];
  for (const { doctor, kind, before: earlier } of doctorNotices(before, after, today)) {
    const record = findDoctor(doctors, doctor) || doctor;
    const label = withDrPrefix(record.name || doctor.name);
    if (!record.phone) {
      problems.push(`${label} has no phone number on file, so was not messaged`);
      continue;
    }
    try {
      const result = await sendTemplate(record.phone, buildDoctorUpdateTemplate(record, kind, after, earlier));
      if (!result.success) problems.push(`${label} could not be messaged (${result.error})`);
    } catch (error) {
      problems.push(`${label} could not be messaged (${error.message})`);
    }
  }
  return problems.length ? `WhatsApp: ${problems.join('; ')}.` : '';
};
