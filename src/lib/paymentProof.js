// Proof of a payment (a screenshot of the UPI success screen, or a PDF),
// stored in Firebase Storage under payment_proofs/.
import { ref, uploadBytes, getDownloadURL } from 'firebase/storage';
import { storage } from './firebase';

export const PROOF_MAX_BYTES = 8 * 1024 * 1024;

// Returns an error message, or '' when the file can be uploaded.
export const checkProofFile = (file) => {
  if (!file) return '';
  const type = String(file.type || '');
  if (!(type.startsWith('image/') || type === 'application/pdf')) return 'Proof must be a picture or a PDF.';
  if (file.size > PROOF_MAX_BYTES) return 'Proof must be smaller than 8 MB.';
  return '';
};

// `key` groups a payment's files, e.g. its normalised transaction ID.
export const uploadPaymentProof = async (file, key) => {
  const problem = checkProofFile(file);
  if (problem) throw new Error(problem);
  const safeName = String(file.name || 'proof').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80);
  const path = `payment_proofs/${String(key || 'misc').replace(/[^A-Za-z0-9_-]+/g, '_')}/${Date.now()}-${safeName}`;
  const fileRef = ref(storage, path);
  await uploadBytes(fileRef, file, { contentType: file.type });
  return { url: await getDownloadURL(fileRef), path, name: file.name || 'proof' };
};
