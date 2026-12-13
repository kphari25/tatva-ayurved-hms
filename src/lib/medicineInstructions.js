// Standard "how to take it" text for the medication table. A kind with a
// `fill` sentence gets it automatically; a kind with several `options` also
// gets a drop-down to pick from.

export const KASHAYAM_INSTRUCTION =
  'Take 15 ml of kashayam mixed with 60ml of lukewarm water twice daily on an empty stomach.';

const CHOORNAM_ORAL =
  'Take 1 tsp of choornam mixed with seasoned buttermilk, half an hour before food.';
const CHOORNAM_PASTE =
  'Mix a sufficient quantity of choornam with dhanyamlam to form a paste. Warm the paste slightly and apply it to the painful area. Leave it on for 1 hour, followed by a warm water bath.';

const HAIR_OIL =
  'Apply hair oil all over the scalp and hair half an hour before bathing. Then wash your hair with a mild cleanser.';
const BODY_OIL =
  'Apply lukewarm oil all over the body half an hour before bathing. Then take a warm water bath using a mild cleanser.';

// `label` is what the drop-down shows; `text` is what goes on the prescription.
const plain = (text) => ({ label: text, text });

export const STANDARD_INSTRUCTIONS = {
  tablet: {
    fill: '',
    options: [
      'Take 2 tablets twice daily on an empty stomach',
      'Take 2 tablets at bedtime',
      'Take 1 tablet twice daily after food',
      'Take 1 tablet half an hour before food',
    ].map(plain),
  },
  kashayam: { fill: KASHAYAM_INSTRUCTION, options: [plain(KASHAYAM_INSTRUCTION)] },
  choornam: {
    fill: CHOORNAM_ORAL,
    options: [
      { label: 'By mouth, with buttermilk', text: CHOORNAM_ORAL },
      { label: 'External paste, with dhanyamlam', text: CHOORNAM_PASTE },
    ],
  },
  oil: {
    fill: '',
    options: [
      { label: 'Hair oil', text: HAIR_OIL },
      { label: 'Body oil', text: BODY_OIL },
      { label: 'Hair and body oil', text: `${HAIR_OIL} ${BODY_OIL}` },
    ],
  },
};

const ALL_STANDARD = Object.values(STANDARD_INSTRUCTIONS).flatMap(k => k.options.map(o => o.text));

// Pack size / maker tags that can follow the medicine's name in inventory,
// e.g. "Rasnadi Kashayam 200ml" or "Rasnadi Choornam (AVS) 50g".
const TRAILING_TAG = /(\s*\([^()]*\)|\s*\[[^\]]*\]|[\s-]*\d+(\.\d+)?\s*(ml|l|ltr|g|gm|gms|grams?)|[\s.,-]+)$/i;

const baseName = (name) => {
  let s = String(name || '').trim();
  while (TRAILING_TAG.test(s)) s = s.replace(TRAILING_TAG, '');
  return s;
};

// 'tablet', 'kashayam', 'choornam', 'oil' or '' (no standard instruction).
// `med` is the inventory item when one was picked — its form/category catches
// medicines whose name doesn't say what they are (e.g. a Gulika). Tablet is
// checked first so that a "Kashayam Tablet" counts as a tablet.
export const medicineForm = (name, med) => {
  if (
    /\btab(let)?s?\b/i.test(name || '') ||
    med?.dosage_form === 'Tablet' ||
    med?.category === 'Ayurvedic Tablets'
  ) return 'tablet';
  const base = baseName(name);
  if (/kashayam$/i.test(base)) return 'kashayam';
  if (/(choornam|choornum|chooranam|churnam|choorna|churna)$/i.test(base)) return 'choornam';
  if (/(\boil|thail?am|thailum|tailam|keram|kuzhambu)$/i.test(base)) return 'oil';
  if (med?.dosage_form === 'Powder (Churna)' || med?.category === 'Ayurvedic Churna') return 'choornam';
  if (med?.dosage_form === 'Oil' || med?.category === 'Ayurvedic Oils') return 'oil';
  return '';
};

// The instructions a row should have once its medicine changes. Text the user
// typed stays, as does a standard sentence that still suits the medicine; an
// empty field or one left over from another kind gets this kind's `fill`.
export const nextInstructions = (current, form) => {
  const text = current || '';
  const kind = STANDARD_INSTRUCTIONS[form];
  if (kind?.options.some(o => o.text === text)) return text;
  if (text.trim() && !ALL_STANDARD.includes(text)) return text;
  return kind?.fill || '';
};
