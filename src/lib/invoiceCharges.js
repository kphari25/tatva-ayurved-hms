// The charge lines of a patient invoice, shared by the Generate Invoice screen
// and the printout so their days and amounts always agree. Medicines are billed
// separately (Medicine Sale), so there are none here and no GST.

const num = (v) => Number(v) || 0;
const sum = (list, key) => list.reduce((total, it) => total + num(it[key]), 0);

const line = (label, amount, days = null, extra = {}) => {
  const perDay = days > 0 ? amount / days : null;
  // A per-day rate is shown only when days × rate gives exactly the amount.
  const exact = perDay !== null && Math.abs(Math.round(perDay * 100) - perDay * 100) < 1e-6;
  return { label, amount, days: days > 0 ? days : null, rate: exact ? perDay : null, ...extra };
};

// Days of diet for the patient and for the bystander, counted separately since
// a bystander often eats fewer meals. Invoices saved before that kept a single
// `mess_days` for both.
export const dietDays = (d) => {
  const shared = num(d.mess_days);
  return {
    patient: d.patient_mess_days === undefined ? shared : num(d.patient_mess_days),
    bystander: d.bystander_mess_days === undefined ? shared : num(d.bystander_mess_days),
  };
};

export const buildChargeLines = (d) => {
  const ip = d.invoice_type === 'IP';
  const stayDays = ip ? num(d.days) : 0;
  const treatments = d.treatment_items || [];
  const treatmentDays = new Set(treatments.map(t => t.date).filter(Boolean)).size;
  const diet = dietDays(d);

  return [
    line('Registration Fee', num(d.registration_fee), null, { alreadyPaid: !!d.reg_fee_already_paid }),
    line(d.room_type ? `Room Rent (${d.room_type})` : 'Room Rent', num(d.room_rent) * stayDays, stayDays),
    line("Doctor's Fees", num(d.doctor_fees), stayDays),
    line('Treatment Charges', sum(treatments, 'price'), treatmentDays),
    line('Patient Diet', ip ? num(d.patient_mess_per_day) * diet.patient : 0, ip ? diet.patient : 0),
    line('Bystander Diet', ip ? num(d.bystander_mess_per_day) * diet.bystander : 0, ip ? diet.bystander : 0),
    // The rest appear only when an amount has been entered.
    line('Nursing Fees', num(d.nursing_fees), stayDays),
    line('Laundry Charges', ip ? num(d.laundry_charges) : 0),
    line('Consultation Fee', num(d.consultation_fees)),
    line('Lab Test Charges', num(d.lab_test_charges)),
    ...(d.additional_charges || []).map(c => line(c.label || 'Additional Charge', num(c.amount))),
  ].filter(l => l.amount > 0);
};

// The charges that fall on one date, for a patient who asks for a bill for that
// day. `d` is the same shape buildChargeLines takes. Only charges that belong to
// a date are here: treatments logged on it, that day's laundry and, for an
// in-patient staying that night, one day of room rent, fees and diet. One-off
// charges (registration, consultation, lab, additional, discount) are left to
// the invoice.
export const buildDayLines = (d, date) => {
  const lines = [];
  const add = (label, rate, qty = 1) => {
    if (rate > 0) lines.push({ label, days: qty, rate, amount: Math.round(rate * qty * 100) / 100 });
  };

  // Stay days are counted as on the invoice: the discharge day is not charged,
  // except when the patient leaves the day they came.
  const staying = d.invoice_type === 'IP' && !!d.admission_date && date >= d.admission_date
    && (!d.discharge_date || date < d.discharge_date || date === d.admission_date);
  const stayDays = num(d.days);
  const perDay = (total) => (stayDays > 0 ? Math.round((num(total) / stayDays) * 100) / 100 : 0);
  const diet = dietDays(d);

  if (staying) {
    add(d.room_type ? `Room Rent (${d.room_type})` : 'Room Rent', num(d.room_rent));
    add("Doctor's Fees", perDay(d.doctor_fees));
    add('Nursing Fees', perDay(d.nursing_fees));
  }

  const treatments = {};
  (d.treatment_items || []).filter(t => t.date === date).forEach(t => {
    const key = `${t.name}__${num(t.price)}`;
    treatments[key] = treatments[key] || { name: t.name, rate: num(t.price), qty: 0 };
    treatments[key].qty += 1;
  });
  Object.values(treatments).forEach(t => add(t.name, t.rate, t.qty));

  if (staying) {
    if (diet.patient > 0) add('Patient Diet', num(d.patient_mess_per_day));
    if (diet.bystander > 0) add('Bystander Diet', num(d.bystander_mess_per_day));
  }
  if (d.invoice_type === 'IP') {
    add('Laundry Charges', sum((d.laundry_items || []).filter(r => r.date === date), 'amount'));
  }
  return lines;
};
