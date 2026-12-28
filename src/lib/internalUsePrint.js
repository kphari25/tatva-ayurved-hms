import { formatDateOnly } from './formatDate';
import { fitToPageCss, fitToPageScript } from './printFit';
import { escapeHtml as esc, escapeHtmlMultiline } from './escapeHtml';
import { HOSPITAL } from './medicineSalePrint';
import { INTERNAL_USE_LABEL, lineAmount, itemsTotal } from './internalUse';

// The printed Internal Use bill: medicines at MRP, no GST and no payment.
export const buildInternalUsePrintHTML = (bill, pageSize = 'A4') => {
  const margin = pageSize === 'A5' ? { v: '10mm', h: '8mm' } : { v: '15mm', h: '12mm' };
  const paper = pageSize === 'A5' ? { w: 148, h: 210 } : { w: 210, h: 297 };
  const printableH = paper.h - 2 * parseFloat(margin.v) - 4;
  const rows = (bill.items || []).map((r, i) => `
      <tr>
        <td>${i + 1}</td>
        <td>${esc(r.name)}</td>
        <td style="text-align:center">${esc(r.batch_number || '—')}</td>
        <td style="text-align:center">${esc(r.quantity)}</td>
        <td style="text-align:right">₹${(parseFloat(r.mrp) || 0).toFixed(2)}</td>
        <td style="text-align:right">₹${lineAmount(r).toFixed(2)}</td>
      </tr>`).join('');

  return `<!DOCTYPE html>
<html>
<head>
  <title>${INTERNAL_USE_LABEL} - ${esc(bill.bill_number || 'Draft')}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    @media print { html { height: auto; } }
    body { font-family: Arial, sans-serif; font-size: 15px; line-height: 1.4; padding: ${margin.v} ${margin.h}; color: #1a1a1a; min-height: ${paper.h}mm; display: flex; flex-direction: column; }
    @media print { body { padding: 0; } }
    ${fitToPageCss(printableH)}
    .page-content { flex: 1 0 auto; }
    @page { size: ${pageSize}; margin: ${margin.v} ${margin.h}; }
    .header { text-align: center; border-bottom: 3px solid #0d9488; padding-bottom: 14px; margin-bottom: 18px; }
    .header h1 { color: #0d9488; font-size: 28px; margin: 8px 0 4px; }
    .header .tagline { color: #666; font-size: 14px; }
    .badge { display: inline-block; border: 2px solid #0d9488; color: #000; padding: 4px 16px; border-radius: 20px; font-size: 13px; font-weight: bold; }
    .info { display: flex; justify-content: space-between; margin: 14px 0 18px; }
    .info-block { font-size: 15px; line-height: 1.8; }
    .info-block b { color: #0d9488; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 18px; }
    th { background: #e6f7f4; color: #000; border-bottom: 2px solid #0d9488; padding: 8px 10px; text-align: left; font-size: 14px; }
    td { border: 1px solid #ddd; padding: 8px 10px; font-size: 14px; }
    tr:nth-child(even) td { background: #f0fdfa; }
    .totals { float: right; width: 280px; page-break-inside: avoid; }
    .totals table { margin: 0; }
    .totals td { border: none; padding: 6px 8px; background: #e6f7f4 !important; color: #000; font-size: 16px; font-weight: bold; }
    .print-footer { flex-shrink: 0; margin-top: 40px; padding: 0 3mm; break-inside: avoid; page-break-inside: avoid; }
    .sig-block { text-align: right; margin-bottom: 18px; }
    .sig-line { border-top: 1px solid #000; width: 200px; margin-top: 40px; margin-left: auto; margin-bottom: 4px; }
    .sig-block .reg { font-size: 12px; color: #555; }
    .page-footer { text-align: center; font-size: 12px; color: #555; border-top: 1px solid #ddd; padding-top: 8px; }
    .footer-bar { height: 6px; background: #0d9488; margin-top: 10px; }
  </style>
</head>
<body>
  <div class="page-content">
  <div class="header">
    <img src="/logo.png" alt="Tatva Ayurved" onerror="this.style.display='none'" style="height:95px;margin-bottom:6px">
    <h1>${HOSPITAL.name}</h1>
    <div class="tagline">${HOSPITAL.tagline}</div>
  </div>

  <div style="text-align:center"><span class="badge">${esc(INTERNAL_USE_LABEL.toUpperCase())}</span></div>

  <div class="info">
    <div class="info-block">
      ${bill.used_for ? `<div><b>Used for:</b> ${esc(bill.used_for)}</div>` : ''}
      ${bill.taken_by ? `<div><b>Taken by:</b> ${esc(bill.taken_by)}</div>` : ''}
    </div>
    <div class="info-block" style="text-align:right">
      <div><b>No:</b> ${esc(bill.bill_number || 'Draft')}</div>
      <div><b>Date:</b> ${formatDateOnly(bill.date, { day: 'numeric', month: 'numeric', year: 'numeric' })}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>#</th><th>Medicine</th>
        <th style="text-align:center">Batch</th>
        <th style="text-align:center">Qty</th>
        <th style="text-align:right">MRP (₹)</th>
        <th style="text-align:right">Amount (₹)</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="totals"><table><tr><td>TOTAL (at MRP)</td><td style="text-align:right">₹${itemsTotal(bill.items).toFixed(2)}</td></tr></table></div>
  <div style="clear:both"></div>
  ${bill.cancelled_at ? '<p style="margin-top:12px;color:#b91c1c;font-weight:bold;text-align:right">CANCELLED</p>' : ''}
  ${bill.notes ? `<div style="margin-top:16px"><b>Notes:</b> ${escapeHtmlMultiline(bill.notes)}</div>` : ''}
  </div>

  <div class="print-footer">
    <div class="sig-block">
      <div class="sig-line"></div>
      <p class="reg">Authorised by</p>
    </div>
    <div class="footer-bar"></div>
    <div class="page-footer">
      ${HOSPITAL.address} &nbsp;|&nbsp; ${HOSPITAL.phone} &nbsp;|&nbsp; ${HOSPITAL.website}<br>
      Reg No: ${HOSPITAL.regNo}
    </div>
  </div>
  ${fitToPageScript({ printableMm: printableH, measureWidthMm: paper.w })}
</body>
</html>`;
};
