// Per-doctor medicine templates: the dose, frequency, instructions and days a
// doctor usually writes for a medicine. Stored one per document in the
// `medicine_templates` collection. These are the pure rules; loading and saving
// is in components/useMedicineTemplates.js.
import { STANDARD_INSTRUCTIONS } from './medicineInstructions.js';

export const TEMPLATE_FIELDS = ['dose', 'frequency', 'instructions', 'days'];

const STANDARD_TEXTS = Object.values(STANDARD_INSTRUCTIONS).flatMap(k => k.options.map(o => o.text));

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

// This medicine's templates for the given doctors, in the doctors' order.
export const templatesFor = (templates, itemName, doctorKeys) => {
  const key = medicineKey(itemName);
  if (!key) return [];
  return doctorKeys.flatMap(dk => templates.filter(t => t.medicine_key === key && t.doctor_key === dk));
};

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
