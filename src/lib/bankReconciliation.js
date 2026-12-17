// Bank-statement reconciliation for UPI receipts. The accountant uploads the
// bank's statement; every credit is matched to a recorded payment by its UPI
// transaction ID (and the amount must agree). Pure functions only — the
// database writes are in billing.js (setPaymentVerification).
import { money, verificationOf } from './payments';
import { normalizeReference } from './paymentReference';

const clean = (v) => String(v ?? '').trim();
const key = (v) => clean(v).toLowerCase().replace(/[^a-z0-9]/g, '');
const amountOf = (v) => {
  const s = clean(v).replace(/[₹,\s]/g, '').replace(/\((.*)\)/, '-$1');
  const n = parseFloat(s.replace(/(cr|dr)$/i, ''));
  return Number.isFinite(n) ? n : null;
};

// Header names banks use, by column role.
const HEADERS = {
  date: ['date', 'txndate', 'transactiondate', 'valuedate', 'postdate', 'postingdate'],
  desc: ['narration', 'description', 'particulars', 'transactiondescription', 'remarks', 'details', 'transactionremarks', 'transactiondetails'],
  credit: ['credit', 'deposit', 'deposits', 'depositamt', 'depositamount', 'creditamount', 'cramount', 'credits', 'amountcredited'],
  debit: ['debit', 'withdrawal', 'withdrawals', 'withdrawalamt', 'withdrawalamount', 'debitamount', 'dramount', 'debits'],
  amount: ['amount', 'transactionamount', 'txnamount'],
  type: ['crdr', 'drcr', 'type', 'transactiontype', 'cr/dr'],
  ref: ['chqrefno', 'refno', 'referenceno', 'referencenumber', 'utr', 'utrno', 'chequeno', 'txnid', 'transactionid', 'chqno', 'refnochqno'],
};

// Finds the header row (the first row naming a date and a narration or amount
// column) and returns { headerIndex, cols } or null.
const findHeader = (rows) => {
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const cells = (rows[i] || []).map(key);
    const cols = {};
    Object.entries(HEADERS).forEach(([role, names]) => {
      const at = cells.findIndex(c => names.includes(c));
      if (at >= 0) cols[role] = at;
    });
    if (cols.date !== undefined && cols.desc !== undefined && (cols.credit !== undefined || cols.amount !== undefined)) {
      return { headerIndex: i, cols };
    }
  }
  return null;
};

// Turns a statement date cell ("17/12/2026", "17-Dec-26", an Excel serial, a Date)
// into YYYY-MM-DD, or '' when it cannot be read.
export const parseStatementDate = (v) => {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    return parseStatementDate(new Date(Math.round((v - 25569) * 86400000) + new Date().getTimezoneOffset() * 60000));
  }
  const s = clean(v);
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -,]*(\d{2,4})/);
  if (m) {
    const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase());
    if (mon >= 0) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${String(mon + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return '';
};

// rows: the sheet as an array of arrays. Returns { credits, error }, where each
// credit is { row, date, description, amount, refText }.
export const parseStatement = (rows) => {
  const header = findHeader(rows || []);
  if (!header) {
    return { credits: [], error: 'Could not find the column headings. The statement needs a Date, a Narration/Description and a Credit (or Amount) column.' };
  }
  const { headerIndex, cols } = header;
  const credits = [];
  for (let i = headerIndex + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    let amount = null;
    if (cols.credit !== undefined) {
      amount = amountOf(r[cols.credit]);
    } else {
      // One Amount column with a Cr/Dr marker (or a Cr/Dr suffix on the number).
      const raw = clean(r[cols.amount]);
      const mark = cols.type !== undefined ? clean(r[cols.type]).toLowerCase() : (raw.match(/(cr|dr)$/i)?.[1] || '').toLowerCase();
      amount = mark.startsWith('cr') ? amountOf(raw) : null;
    }
    if (!(amount > 0)) continue;
    const description = clean(r[cols.desc]);
    credits.push({
      row: i + 1,
      date: parseStatementDate(r[cols.date]),
      description,
      amount: money(amount),
      refText: cols.ref !== undefined ? clean(r[cols.ref]) : '',
    });
  }
  if (!credits.length) return { credits, error: 'No credit (money received) rows were found in this statement.' };
  return { credits, error: '' };
};

// Does this credit mention this transaction ID? Whole tokens match first; a
// long ID is also found inside a run-together narration ("UPI/CR/4123.../NAME").
const mentions = (credit, reference) => {
  const text = `${credit.description} ${credit.refText}`.toUpperCase();
  const tokens = text.split(/[^A-Z0-9]+/).filter(Boolean);
  if (tokens.includes(reference)) return true;
  return reference.length >= 10 && text.replace(/[^A-Z0-9]/g, '').includes(reference);
};

// credits: from parseStatement. references: records of `payment_references`
// ({ reference, amount, verification, released, patient_name, bill_number, ... }).
// Returns:
//   matched       — ID found and amount agrees; `alreadyVerified` says whether it needs marking
//   mismatched    — ID found but the amount differs (never marked automatically)
//   unmatched     — credits that mention no recorded transaction ID
//   notInStatement— pending payments whose ID is not in this statement
//   duplicates    — transaction IDs that appear on more than one credit
export const reconcile = (credits, references) => {
  const live = (references || []).filter(r => !r.released && r.reference);
  const byRef = new Map(live.map(r => [normalizeReference(r.reference), r]));
  const seen = new Map(); // reference -> credit rows
  const matched = [];
  const mismatched = [];
  const unmatched = [];

  credits.forEach(credit => {
    const hits = [...byRef.keys()].filter(ref => mentions(credit, ref));
    if (!hits.length) { unmatched.push(credit); return; }
    hits.forEach(ref => {
      const record = byRef.get(ref);
      seen.set(ref, [...(seen.get(ref) || []), credit]);
      const item = { credit, record, reference: ref };
      if (money(record.amount) === credit.amount) {
        matched.push({ ...item, alreadyVerified: verificationOf(record) === 'verified', failed: verificationOf(record) === 'failed' });
      } else {
        mismatched.push(item);
      }
    });
  });

  const duplicates = [...seen.entries()].filter(([, list]) => list.length > 1).map(([reference, list]) => ({ reference, credits: list }));
  const dupRefs = new Set(duplicates.map(d => d.reference));
  const notInStatement = live.filter(r => verificationOf(r) === 'pending' && !seen.has(normalizeReference(r.reference)));
  return {
    // A transaction ID credited twice is held back for a person to look at.
    matched: matched.filter(m => !dupRefs.has(m.reference)),
    held: matched.filter(m => dupRefs.has(m.reference)),
    mismatched, unmatched, notInStatement, duplicates,
  };
};
