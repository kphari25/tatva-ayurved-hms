// Loads a patient's logged activities and downloads them as a PDF or Excel file.
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import * as XLSX from 'xlsx';
import { db } from './firebase';
import {
  buildActivities, buildActivityHTML, buildActivitySheet, activityFileName,
  paginateRows, PAGE_W_PX, PAGE_H_PX,
} from './activityHistory';

// Read fresh from the database (not from whatever the open modal holds), so the
// download covers OP and IP alike, whichever case sheet it's started from.
const loadActivities = async (patientId) => {
  const logOf = async (name) => {
    const snap = await getDocs(query(collection(db, name), where('patient_id', '==', patientId)));
    return snap.docs.map(d => d.data());
  };
  const [opVisits, ipDaily, ipSheet] = await Promise.all([
    logOf('op_visit_notes'),
    logOf('daily_progress'),
    getDoc(doc(db, 'ip_case_sheets', patientId)),
  ]);
  return buildActivities({ opVisits, ipDaily, followUps: ipSheet.data()?.follow_ups || [] });
};

export const buildActivityPdf = async (patient, activities) => {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);

  const iframe = document.createElement('iframe');
  iframe.style.cssText = `position:fixed;left:-10000px;top:0;width:${PAGE_W_PX}px;height:${PAGE_H_PX}px;border:0;visibility:hidden;`;
  document.body.appendChild(iframe);
  try {
    await new Promise((resolve) => {
      iframe.onload = resolve;
      iframe.srcdoc = buildActivityHTML(patient, activities);
    });
    const frame = iframe.contentDocument;
    if (frame.fonts?.ready) await frame.fonts.ready;

    // Split the one long table into page-sized copies, each repeating the
    // table header (the first also keeps the patient details).
    const first = frame.querySelector('.page');
    const rows = [...first.querySelectorAll('tbody tr')];
    const heights = rows.map(r => r.getBoundingClientRect().height);
    const tableTop = first.querySelector('table').getBoundingClientRect().top;
    const headH = first.querySelector('thead').getBoundingClientRect().height;
    // Room for rows below the first page's details, with a bottom margin.
    const available = PAGE_H_PX - tableTop - headH - 34;
    const groups = paginateRows(heights, available);

    const template = first.cloneNode(true);
    template.querySelector('tbody').innerHTML = '';
    first.remove();
    const pages = groups.map((group, n) => {
      const page = template.cloneNode(true);
      group.forEach(i => page.querySelector('tbody').appendChild(rows[i]));
      page.insertAdjacentHTML('beforeend', `<div class="page-no">Page ${n + 1} of ${groups.length}</div>`);
      frame.body.appendChild(page);
      return page;
    });

    const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    // One page at a time: a single canvas of a long stay would exceed the
    // browser's maximum canvas size.
    for (let n = 0; n < pages.length; n++) {
      const canvas = await html2canvas(pages[n], { scale: 2, backgroundColor: '#ffffff', windowWidth: PAGE_W_PX });
      if (n > 0) pdf.addPage();
      // Shrinks only a page holding a single over-long row.
      const fit = Math.min(pageW / canvas.width, pageH / canvas.height);
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, canvas.width * fit, canvas.height * fit);
    }
    return pdf;
  } finally {
    iframe.remove();
  }
};

const saveExcel = (patient, activities) => {
  const { rows, widths } = buildActivitySheet(patient, activities);
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet['!cols'] = widths;
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, sheet, 'Activity History');
  XLSX.writeFile(book, activityFileName(patient, 'xlsx'));
};

// format: 'pdf' | 'excel'. Resolves false when there is nothing to download.
export const downloadActivityHistory = async (patient, format) => {
  const activities = await loadActivities(patient?.id || patient?.firebaseId);
  if (!activities.length) return false;
  if (format === 'excel') saveExcel(patient, activities);
  else (await buildActivityPdf(patient, activities)).save(activityFileName(patient, 'pdf'));
  return true;
};
