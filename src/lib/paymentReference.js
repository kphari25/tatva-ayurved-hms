// Transaction IDs for UPI receipts. A UPI payment must carry the bank's
// transaction ID (UTR), and one ID can be recorded only once: billing.js keeps
// one record per ID in `payment_references`, written in the same database
// transaction as the payment. Pure helpers only.
import { ADVANCE_MODE } from './payments';

export const REFERENCE_MODES = ['UPI'];
export const needsReference = (mode) => REFERENCE_MODES.includes(mode);

// "  utr 1234 5678 90 " → "UTR1234567890" (the form that is compared and stored).
export const normalizeReference = (raw) => String(raw ?? '').trim().toUpperCase().replace(/\s+/g, '');

// Returns { error } or { reference }.
export const checkReference = (raw) => {
  const reference = normalizeReference(raw);
  if (!reference) return { error: 'Enter the UPI transaction ID.' };
  if (reference.length < 8) return { error: 'The UPI transaction ID looks too short. Copy it exactly from the payment screen.' };
  if (reference.length > 40 || !/^[A-Z0-9_-]+$/.test(reference)) {
    return { error: 'The UPI transaction ID can have only letters and numbers.' };
  }
  return { reference };
};

// Document id of the record that reserves a transaction ID.
export const referenceDocId = (reference) => normalizeReference(reference);

// True when any payment in the list is a UPI receipt (advances applied to a
// bill were counted when the advance was received, so they never need one).
export const paymentsNeedReference = (payments) =>
  (payments || []).some(p => p.mode !== ADVANCE_MODE && needsReference(p.mode));

export const duplicateReferenceMessage = (existing) => {
  const where = existing.bill_number
    ? `${existing.bill_kind === 'advance' ? 'advance' : 'bill'} ${existing.bill_number}`
    : 'an advance';
  const who = existing.patient_name ? ` for ${existing.patient_name}` : '';
  const when = existing.date ? ` on ${existing.date}` : '';
  return `This UPI transaction ID was already recorded${who}${when} (${where}). A transaction ID can be used only once.`;
};
