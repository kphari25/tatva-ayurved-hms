// The receipt handed to a patient when they pay an advance (money taken before
// there is an invoice). A5 portrait, same letterhead as the bills.
import { formatDateOnly } from './formatDate';
import { escapeHtml as esc } from './escapeHtml';
import { HOSPITAL } from './medicineSalePrint';
import { ADVANCE_MODE, isCancelled, money } from './payments';

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const below100 = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const below1000 = (n) => (n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${below100(n % 100)}` : ''}` : below100(n));

// 12500.5 -> "Rupees Twelve Thousand Five Hundred and Fifty Paise Only" (Indian
// grouping: thousand, lakh, crore).
export const rupeesInWords = (amount) => {
  const value = money(amount);
  const rupees = Math.floor(value);
  const paise = Math.round((value - rupees) * 100);
  const parts = [];
  let rest = rupees;
  [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']].forEach(([size, name]) => {
    const n = Math.floor(rest / size);
    if (n > 0) { parts.push(`${below1000(n)} ${name}`); rest -= n * size; }
  });
  if (rest > 0) parts.push(below1000(rest));
  const rupeeText = parts.length ? parts.join(' ') : 'Zero';
  return `Rupees ${rupeeText}${paise ? ` and ${below100(paise)} Paise` : ''} Only`;
};

// Advances have no running number, so the receipt number is the date plus the
// last characters of the record id, e.g. ADV-20261217-K3PQ.
export const advanceReceiptNumber = (advance) => {
  const day = String(advance.date || '').replace(/\D/g, '').slice(0, 8);
  const tail = String(advance.id || '').slice(-4).toUpperCase();
  return `ADV-${day}${tail ? `-${tail}` : ''}`;
};

export const buildAdvanceReceiptHTML = (advance) => {
  const number = advanceReceiptNumber(advance);
  const cancelled = isCancelled(advance);
  const line = (label, value) => (value ? `<tr><td class="k">${label}</td><td>${esc(value)}</td></tr>` : '');
  const mode = advance.mode && advance.mode !== ADVANCE_MODE ? advance.mode : '';
  const registration = advance.purpose === 'registration';
  return `<!DOCTYPE html>
<html>
<head>
  <title>${registration ? 'Registration Fee' : 'Advance'} Receipt - ${esc(number)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    @page { size: A5; margin: 10mm 8mm; }
    body { font-family: Arial, sans-serif; font-size: 15px; line-height: 1.4; padding: 10mm 8mm; color: #1a1a1a; position: relative; }
    @media print { body { padding: 0; } }
    .header { text-align: center; border-bottom: 3px solid #0d9488; padding-bottom: 10px; margin-bottom: 14px; }
    .header h1 { color: #0d9488; font-size: 24px; margin: 6px 0 2px; }
    .header .tagline { color: #666; font-size: 13px; }
    .badge { display: inline-block; border: 2px solid #0d9488; color: #000; padding: 4px 16px; border-radius: 20px; font-size: 13px; font-weight: bold; }
    .top { display: flex; justify-content: space-between; margin: 14px 0; font-size: 14px; }
    .top b { color: #0d9488; }
    table.details { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
    table.details td { padding: 7px 8px; border-bottom: 1px solid #e5e7eb; font-size: 14px; vertical-align: top; }
    table.details td.k { width: 36%; color: #555; }
    .amount { border: 2px solid #0d9488; border-radius: 8px; padding: 10px 14px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; }
    .amount .label { font-size: 14px; color: #555; }
    .amount .value { font-size: 24px; font-weight: bold; color: #0d9488; }
    .words { font-size: 13px; color: #333; margin-bottom: 14px; }
    .note { font-size: 12px; color: #666; margin-bottom: 18px; }
    .sig { text-align: right; margin-top: 36px; }
    .sig-line { border-top: 1px solid #000; width: 180px; margin-left: auto; margin-bottom: 4px; }
    .sig p { font-size: 12px; color: #555; }
    .thank-you { text-align: center; font-size: 13px; color: #888; margin: 14px 0 8px; }
    .footer-bar { height: 6px; background: #0d9488; }
    .page-footer { text-align: center; font-size: 11px; color: #555; padding-top: 6px; }
    .cancelled { position: absolute; top: 45%; left: 0; right: 0; text-align: center; font-size: 56px; font-weight: bold; color: rgba(185, 28, 28, 0.25); transform: rotate(-20deg); }
  </style>
</head>
<body>
  <div class="header">
    <img src="/logo.png" alt="Tatva Ayurved" onerror="this.style.display='none'" style="height:70px;margin-bottom:4px">
    <h1>${HOSPITAL.name}</h1>
    <div class="tagline">${HOSPITAL.tagline}</div>
  </div>
  <div style="text-align:center"><span class="badge">${registration ? 'REGISTRATION FEE RECEIPT' : 'ADVANCE RECEIPT'}</span></div>

  <div class="top">
    <div><b>Receipt No:</b> ${esc(number)}</div>
    <div><b>Date:</b> ${formatDateOnly(advance.date, { day: 'numeric', month: 'numeric', year: 'numeric' })}</div>
  </div>

  <table class="details">
    ${line('Received from', advance.patient_name)}
    ${line('MRD No', advance.mrd_number)}
    ${line('Payment mode', mode)}
    ${line('Transaction ID', advance.reference)}
    ${line('Remarks', advance.note)}
  </table>

  <div class="amount">
    <span class="label">${registration ? 'Registration fee received' : 'Advance received'}</span>
    <span class="value">₹${money(advance.amount).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
  </div>
  <p class="words">${esc(rupeesInWords(advance.amount))}</p>
  <p class="note">${registration
    ? 'This amount will be adjusted against the registration fee on your invoice.'
    : 'This amount is held as an advance and will be adjusted against your invoice, or refunded if unused.'}</p>

  <div class="sig">
    <div class="sig-line"></div>
    <p>${esc(advance.created_by_name || 'Cashier')}</p>
    <p>Authorised signatory</p>
  </div>
  <div class="thank-you">Thank you for choosing ${HOSPITAL.name}!</div>
  <div class="footer-bar"></div>
  <div class="page-footer">${HOSPITAL.address} &nbsp;|&nbsp; ${HOSPITAL.phone} &nbsp;|&nbsp; ${HOSPITAL.website}<br>Reg No: ${HOSPITAL.regNo}</div>
  ${cancelled ? '<div class="cancelled">CANCELLED</div>' : ''}
</body>
</html>`;
};
