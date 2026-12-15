// Builds the doctors list from the two places a doctor can be recorded (see
// doctors.js for why there are two). Pure — it takes plain rows — so the browser
// (client Firestore) and the server (Admin SDK) share one definition of who
// counts as a doctor.
const DOCTOR_KEYWORDS = ['doctor', 'physician', 'consultant', 'vaidya', 'surgeon', 'rmo', 'medical'];

export const normalizeDocName = (s) => (s || '').replace(/^dr\.?\s*/i, '').trim().toLowerCase();

// hrRows: hr_employees rows; userRows: users rows with role 'doctor'. Each row is { id, ...fields }.
export const buildDoctorsList = (hrRows, userRows) => {
  const hrDoctors = hrRows
    .filter(e => {
      const haystack = `${e.department || ''} ${e.designation || ''} ${e.role || ''}`.toLowerCase();
      return DOCTOR_KEYWORDS.some(k => haystack.includes(k));
    })
    .map(e => ({
      id: e.id,
      name: `${e.first_name || ''} ${e.last_name || ''}`.trim() || e.name || '',
      designation: e.designation || e.department || '',
      qualification: e.qualification || '',
      registrationNumber: e.registrationNumber || '',
      phone: e.phone || e.mobile || '',
      source: 'hr_employees',
    }));

  const userDoctors = userRows
    .map(u => ({
      id: u.id,
      name: u.name || '',
      designation: u.designation || u.department || '',
      // The designation typed in User Management for this doctor (no department fallback)
      explicitDesignation: (u.designation || '').trim(),
      qualification: u.qualification || '',
      registrationNumber: u.registrationNumber || '',
      phone: u.phone || '',
      source: 'users',
    }))
    .filter(u => u.name);

  // De-dupe by normalized name — prefer the hr_employees entry (richer
  // data: designation, registration number) when the same doctor exists in
  // both places.
  const byName = new Map();
  [...hrDoctors, ...userDoctors].forEach(entry => {
    const key = normalizeDocName(entry.name);
    if (!key) return;
    const existing = byName.get(key);
    if (!existing || (existing.source !== 'hr_employees' && entry.source === 'hr_employees')) {
      byName.set(key, entry);
    }
  });
  // A designation set in User Management is the one the clinic chose on purpose, so
  // it wins over the HR record's (or the department fallback) for the same doctor.
  userDoctors.forEach(u => {
    if (!u.explicitDesignation) return;
    const kept = byName.get(normalizeDocName(u.name));
    if (kept) kept.designation = u.explicitDesignation;
  });

  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
};
