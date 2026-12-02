// Calls the /api/translate-speech serverless function (Malayalam dictation ->
// English clinical text). Only the dictated text itself is sent.
export const translateSpeech = async (text) => {
  try {
    const token = localStorage.getItem('sessionToken') || '';
    const response = await fetch('/api/translate-speech', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ text }),
    });
    if (response.status === 403) throw new Error('Your sign-in has expired. Please log out and log back in, then try again.');
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || `Request failed (${response.status})`);
    return { success: true, english: result.english, uncertain: result.uncertain || [] };
  } catch (error) {
    console.error('Error translating speech:', error);
    return { success: false, error: error.message };
  }
};
