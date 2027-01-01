// The Approver group: who may approve what. Kept in settings/approvers, which
// only an admin can write (firestore.rules):
//   { medicine: [userId], expense: [userId], added_at: { medicine: { userId: iso } } }
export const APPROVER_CATEGORIES = {
  medicine: { label: 'Medicine', about: 'Approves or rejects purchase requests' },
  expense: { label: 'Expense', about: 'Expenses do not need approval yet' },
};

export const isApproverFor = (approvers, userId, category) =>
  Boolean(userId && approvers?.[category]?.includes(userId));

export const approverCategories = (approvers, userId) =>
  Object.keys(APPROVER_CATEGORIES).filter(c => isApproverFor(approvers, userId, c));

const addedAt = (approvers, userId, category) => approvers?.added_at?.[category]?.[userId] || '';

// Categories the user has been added to and not yet been told about.
export const unseenCategories = (approvers, userId, seen = {}) =>
  approverCategories(approvers, userId).filter(c => seen[c] !== addedAt(approvers, userId, c));

// What to store as seen once the user has been told.
export const seenNow = (approvers, userId) =>
  Object.fromEntries(approverCategories(approvers, userId).map(c => [c, addedAt(approvers, userId, c)]));

// The settings document with one user's categories set to `categories`.
export const withUserCategories = (current, userId, categories, at) => {
  const next = { added_at: {} };
  Object.keys(APPROVER_CATEGORIES).forEach(c => {
    const had = isApproverFor(current, userId, c);
    const has = categories.includes(c);
    const others = (current?.[c] || []).filter(id => id !== userId);
    next[c] = has ? [...others, userId] : others;
    const times = { ...(current?.added_at?.[c] || {}) };
    if (has && !had) times[userId] = at;
    if (!has) delete times[userId];
    next.added_at[c] = times;
  });
  return next;
};
