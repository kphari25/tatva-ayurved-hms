// Standard "how to take it" text for the medication table. Kashayams get one
// fixed sentence; tablets get a short list to pick from.

export const KASHAYAM_INSTRUCTION =
  'Take 15 ml of kashayam mixed with 60ml of lukewarm water twice daily on an empty stomach.';

export const TABLET_INSTRUCTIONS = [
  'Take 2 tablets twice daily on an empty stomach',
  'Take 2 tablets at bedtime',
  'Take 1 tablet twice daily after food',
  'Take 1 tablet half an hour before food',
];

// Pack size / maker tags that can follow the medicine's name in inventory,
// e.g. "Rasnadi Kashayam 200ml" or "Rasnadi Kashayam (AVS)".
const TRAILING_TAG = /(\s*\([^()]*\)|\s*\[[^\]]*\]|[\s-]*\d+(\.\d+)?\s*(ml|l|ltr)|[\s.,-]+)$/i;

const baseName = (name) => {
  let s = String(name || '').trim();
  while (TRAILING_TAG.test(s)) s = s.replace(TRAILING_TAG, '');
  return s;
};

// 'tablet', 'kashayam' or '' (no standard instruction). `med` is the inventory
// item when one was picked — its form/category catches tablets whose name
// doesn't say so (e.g. a Gulika). Tablet is checked first so that a
// "Kashayam Tablet" counts as a tablet.
export const medicineForm = (name, med) => {
  if (
    /\btab(let)?s?\b/i.test(name || '') ||
    med?.dosage_form === 'Tablet' ||
    med?.category === 'Ayurvedic Tablets'
  ) return 'tablet';
  return /kashayam$/i.test(baseName(name)) ? 'kashayam' : '';
};

// The instructions a row should have once its medicine changes. Text the user
// typed or picked stays; only an empty field or our own auto-filled sentence is
// replaced, so it never lingers on a different kind of medicine.
export const nextInstructions = (current, form) => {
  const text = current || '';
  if (form === 'kashayam') return text.trim() ? text : KASHAYAM_INSTRUCTION;
  if (text === KASHAYAM_INSTRUCTION) return '';
  if (form !== 'tablet' && TABLET_INSTRUCTIONS.includes(text)) return '';
  return text;
};
