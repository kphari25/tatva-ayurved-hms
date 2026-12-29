// Per-doctor medicine templates: the dose, frequency, instructions and days a
// doctor usually writes for a medicine. Stored one per document in the
// `medicine_templates` collection. These are the pure rules; loading and saving
// is in components/useMedicineTemplates.js.
import { STANDARD_TEXTS } from './medicineInstructions.js';

export const TEMPLATE_FIELDS = ['dose', 'frequency', 'instructions', 'days'];

const clean = (v) => String(v ?? '').trim();

// Templates belong to a medicine by name, so they survive a new batch or a
// re-imported inventory item.
export const medicineKey = (name) => clean(name).toLowerCase().replace(/\s+/g, ' ');

export const templateValues = (source) =>
  Object.fromEntries(TEMPLATE_FIELDS.map(f => [f, clean(source?.[f])]));

export const hasTemplateValues = (source) => TEMPLATE_FIELDS.some(f => clean(source?.[f]));

export const sameValues = (a, b) => TEMPLATE_FIELDS.every(f => clean(a?.[f]) === clean(b?.[f]));

export const templateSummary = (t) =>
  [t.dose, t.frequency, t.instructions, clean(t.days) && `${clean(t.days)} days`]
    .map(clean)
    .filter(Boolean)
    .join(' · ');

// Names with blanks and repeats (however capitalised or spaced) left out.
export const uniqueNames = (names) => {
  const seen = new Map();
  names.map(clean).forEach(name => {
    const key = medicineKey(name);
    if (key && !seen.has(key)) seen.set(key, name);
  });
  return [...seen.values()];
};

// The medicines a template covers. Templates saved before a template could
// hold several have only `medicine_name`.
export const templateNames = (t) => uniqueNames(t?.medicine_names?.length ? t.medicine_names : [t?.medicine_name]);

export const templateCovers = (t, itemName) => {
  const key = medicineKey(itemName);
  return !!key && templateNames(t).some(n => medicineKey(n) === key);
};

// This medicine's templates for the given doctors, in the doctors' order.
export const templatesFor = (templates, itemName, doctorKeys) =>
  doctorKeys.flatMap(dk => templates.filter(t => t.doctor_key === dk && templateCovers(t, itemName)));

// The template to fill in without asking: only when the first doctor who has any
// for this medicine has exactly one. With several, the doctor picks.
export const autoTemplate = (matches) => {
  if (!matches.length) return null;
  return matches.filter(t => t.doctor_key === matches[0].doctor_key).length === 1 ? matches[0] : null;
};

// Empties the fields that still hold what `template` put there.
export const removeTemplate = (row, template) => {
  const next = { ...row, template_id: '' };
  if (!template) return next;
  TEMPLATE_FIELDS.forEach(f => {
    if (clean(template[f]) && clean(row[f]) === clean(template[f])) next[f] = '';
  });
  return next;
};

// Fills a row from a template. Automatic filling leaves alone anything already
// written (standard instructions don't count as written); `overwrite` is for a
// template the user picked.
export const applyTemplate = (row, template, { overwrite = false } = {}) => {
  const next = { ...row, template_id: template.id };
  TEMPLATE_FIELDS.forEach(f => {
    const value = clean(template[f]);
    if (!value) return;
    const free = !clean(row[f]) || (f === 'instructions' && STANDARD_TEXTS.includes(row[f]));
    if (overwrite || free) next[f] = value;
  });
  return next;
};
