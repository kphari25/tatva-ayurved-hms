// "How to take it" sentences for the medication table. The Instructions box
// offers this list and searches it as the user types; some kinds of medicine
// also get their sentence filled in when the medicine is chosen.

// `forms`: the kinds of medicine the sentence is listed first for.
// `words`: extra words that find it besides the ones in the sentence.
const entry = (text, forms, words = '') => ({ text, forms, words });

export const INSTRUCTION_LIST = [
  entry('Take 15 ml of kashayam mixed with 60 ml of lukewarm water twice daily on an empty stomach.', ['kashayam'], 'kashayam kwath'),
  entry('Take 2 tablets twice daily on an empty stomach.', ['tablet'], 'tablets gulika vati'),
  entry('Take 2 tablets at bedtime.', ['tablet'], 'tablets gulika vati night'),
  entry('Take 1 tablet twice daily after food.', ['tablet'], 'tablets gulika vati'),
  entry('Take 1 tablet half an hour before food.', ['tablet'], 'tablets gulika vati'),
  entry('Take 30 ml of arishtam twice daily after food.', ['arishtam'], 'arishtam arishta asavam'),
  entry('Take 1 tsp of choornam mixed with seasoned buttermilk, half an hour before food.', ['choornam'], 'churna powder'),
  entry('Take 20 g of powder (4 tsp) mixed with water on an empty stomach. Keep sipping warm water throughout the process. Once you feel that your stomach has cleared, have some kanji (rice gruel). Try to consume light, easily digestible food for the rest of the day and the following day.', ['choornam'], 'choornam churna powder virechanam purgation'),
  entry('Take 1 tsp of lehyam at bedtime.', ['lehyam'], 'lehyam leham night'),
  entry('Take 10 ml of syrup twice daily after food.', ['syrup'], 'syrup'),
  entry('Apply hair oil all over the scalp and hair half an hour before bathing. Then wash your hair with a mild cleanser.', ['oil'], 'thailam head'),
  entry('Apply lukewarm oil all over the body half an hour before bathing. Then take a warm water bath using a mild cleanser.', ['oil'], 'thailam abhyangam'),
  entry('Apply the lotion all over the scalp 20 minutes before bathing. Then wash your hair with plain water; shampoo is not required.', ['lotion'], 'lotion head hair'),
  entry('Mix a sufficient quantity of choornam with dhanyamlam to form a paste. Warm the paste slightly and apply it to the painful area. Leave it on for 1 hour, followed by a warm water bath.', ['choornam'], 'churna powder external lepam'),
  entry('Apply the ointment to the affected area and leave it on for 1 hour. Then wash it off with lukewarm water.', ['ointment'], 'ointment cream'),
  entry('Apply it to the painful area.', ['ointment', 'oil'], 'pain external liniment gel balm'),
  entry('Apply the ointment all over the face and leave it on overnight. The next morning, wash it off with a mild cleanser.', ['ointment'], 'ointment cream face night'),
  entry('Mix the choornam and oil on a heated spoon. Apply the mixture to the bregma point (the centre of the head) and leave it on for 30 minutes. Then gently wipe it off with a cloth.', ['choornam', 'oil'], 'thalam talam head'),
];

const listed = (start) => INSTRUCTION_LIST.find(e => e.text.startsWith(start)).text;

// Filled in as soon as a medicine of this kind is chosen. Kinds used in more
// than one way (tablets, body or hair oil, ointments) are left to be picked.
const FILL = {
  kashayam: listed('Take 15 ml of kashayam'),
  arishtam: listed('Take 30 ml of arishtam'),
  choornam: listed('Take 1 tsp of choornam'),
  lehyam: listed('Take 1 tsp of lehyam'),
  syrup: listed('Take 10 ml of syrup'),
  lotion: listed('Apply the lotion'),
};
export const KASHAYAM_INSTRUCTION = FILL.kashayam;

// Earlier wordings, still found on saved sheets and templates. They count as
// standard text, so changing the medicine replaces them.
const OLD_HAIR_OIL =
  'Apply hair oil all over the scalp and hair half an hour before bathing. Then wash your hair with a mild cleanser.';
const OLD_BODY_OIL =
  'Apply lukewarm oil all over the body half an hour before bathing. Then take a warm water bath using a mild cleanser.';
const OLD_TEXTS = [
  'Take 15 ml of kashayam mixed with 60ml of lukewarm water twice daily on an empty stomach.',
  'Take 2 tablets twice daily on an empty stomach',
  'Take 2 tablets at bedtime',
  'Take 1 tablet twice daily after food',
  'Take 1 tablet half an hour before food',
  'Mix a sufficient quantity of choornam with dhanyamlam to form a paste. Warm the paste slightly and apply it to the painful area. Leave it on for 1 hour, followed by a warm water bath.',
  OLD_HAIR_OIL,
  OLD_BODY_OIL,
  `${OLD_HAIR_OIL} ${OLD_BODY_OIL}`,
  'Take 20 g (4 tsp) of powder mixed with water on an empty stomach.',
  'Apply hair oil to the scalp and hair 30 minutes before bathing; wash with a mild cleanser afterward.',
  'Apply lukewarm oil all over the body 30 minutes before bathing; follow with a warm water bath using a mild cleanser.',
  'Apply the lotion to the scalp 20 minutes before bathing; wash with plain water. Shampoo is not required.',
  'Mix choornam with dhanyamlam to form a paste, warm slightly, apply to the affected area for 1 hour, then take a warm water bath.',
  'Apply the ointment to the affected area for 1 hour, then wash off with lukewarm water.',
  'Apply to the painful area as directed.',
  'Apply the ointment all over the face and leave it overnight; wash off with a mild cleanser the next morning.',
  'Mix the choornam and oil on a heated spoon, apply to the bregma point (centre of the head), leave for 30 minutes, then gently wipe off with a cloth.',
];

export const STANDARD_TEXTS = [...INSTRUCTION_LIST.map(e => e.text), ...OLD_TEXTS];

const wordsOf = (text) => String(text || '').toLowerCase().match(/[a-z0-9]+/g) || [];

// The list with this kind of medicine's sentences first.
const orderedFor = (form) =>
  [...INSTRUCTION_LIST].sort((a, b) => b.forms.includes(form) - a.forms.includes(form));

// Sentences containing every typed word (each may be just its beginning).
// Nothing typed gives the whole list.
export const searchInstructions = (query, form) => {
  const typed = wordsOf(query);
  return orderedFor(form)
    .filter(e => {
      const words = wordsOf(`${e.text} ${e.words}`);
      return typed.every(t => words.some(w => w.startsWith(t)));
    })
    .map(e => e.text);
};

// Splits the box into the standard sentences already in it and what has been
// typed after them, so a second sentence can be searched for and added.
export const splitInstructions = (value) => {
  let rest = String(value || '');
  const chosen = [];
  let match;
  while ((match = STANDARD_TEXTS.find(t => rest.startsWith(t)))) {
    chosen.push(match);
    rest = rest.slice(match.length).trimStart();
  }
  return { chosen: chosen.join(' '), typed: rest };
};

// Pack size / maker tags that can follow the medicine's name in inventory,
// e.g. "Rasnadi Kashayam 200ml" or "Rasnadi Choornam (AVS) 50g".
const TRAILING_TAG = /(\s*\([^()]*\)|\s*\[[^\]]*\]|[\s-]*\d+(\.\d+)?\s*(ml|l|ltr|g|gm|gms|grams?)|[\s.,-]+)$/i;

const baseName = (name) => {
  let s = String(name || '').trim();
  while (TRAILING_TAG.test(s)) s = s.replace(TRAILING_TAG, '');
  return s;
};

// 'tablet', 'kashayam', 'arishtam', 'choornam', 'lehyam', 'syrup', 'oil',
// 'lotion', 'ointment' or '' (not known).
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
  if (/(arishtam|arishta|aristam)$/i.test(base)) return 'arishtam';
  if (/(lehyam|lehya|leham)$/i.test(base)) return 'lehyam';
  if (/syrup$/i.test(base)) return 'syrup';
  if (/lotion$/i.test(base)) return 'lotion';
  if (/(ointment|cream)$/i.test(base)) return 'ointment';
  if (/(\boil|thail?am|thailum|tailam|keram|kuzhambu)$/i.test(base)) return 'oil';
  if (med?.dosage_form === 'Powder (Churna)' || med?.category === 'Ayurvedic Churna') return 'choornam';
  if (med?.dosage_form === 'Oil' || med?.category === 'Ayurvedic Oils') return 'oil';
  if (med?.dosage_form === 'Syrup' || med?.category === 'Ayurvedic Syrups') return 'syrup';
  if (med?.dosage_form === 'Ointment') return 'ointment';
  return '';
};

// The instructions a row should have once its medicine changes. Text the user
// wrote stays, as does a standard sentence that suits the medicine; an empty
// field or one left over from another kind gets this kind's sentence.
export const nextInstructions = (current, form) => {
  const text = current || '';
  if (INSTRUCTION_LIST.some(e => e.text === text && e.forms.includes(form))) return text;
  if (text.trim() && !STANDARD_TEXTS.includes(text)) return text;
  return FILL[form] || '';
};
