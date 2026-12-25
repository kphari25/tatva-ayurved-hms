import { useEffect, useRef, useState, useCallback } from 'react';

// Automatic logout after a period with no keyboard / mouse / touch / scroll
// activity. The last-activity time lives in localStorage so every open tab of
// the app shares one clock (activity in any tab keeps all of them signed in),
// and so a tab that was closed or asleep is judged by real elapsed time rather
// than by a timer the browser may have paused.

export const IDLE_TIMEOUT_MS = 15 * 60 * 1000; // unless the user has their own
export const MIN_IDLE_MINUTES = 2; // leaves room for the warning
export const MAX_IDLE_MINUTES = 240;
export const IDLE_WARNING_MS = 60 * 1000; // warn this long before logging out

const KEY = 'lastActivityAt';
const ACTIVITY_EVENTS = ['mousemove', 'mousedown', 'keydown', 'wheel', 'scroll', 'touchstart', 'click'];

export const markActivity = () => {
  try { localStorage.setItem(KEY, String(Date.now())); } catch { /* storage unavailable */ }
};

export const clearActivity = () => {
  try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
};

export const getLastActivity = () => {
  try {
    const v = Number(localStorage.getItem(KEY));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
};

// The limit for this user: their idle_timeout_minutes (set in User
// Management), or the standard one when it is blank or unusable.
export const idleTimeoutMsFor = (user) => {
  const minutes = Number(user?.idle_timeout_minutes);
  if (!(minutes > 0)) return IDLE_TIMEOUT_MS;
  return Math.min(MAX_IDLE_MINUTES, Math.max(MIN_IDLE_MINUTES, Math.round(minutes))) * 60 * 1000;
};

// True when a saved login has been idle past the limit (e.g. the browser was
// closed and reopened later). No recorded activity at all counts as fresh.
export const isSessionIdleExpired = (timeoutMs = IDLE_TIMEOUT_MS) => {
  const last = getLastActivity();
  return last !== null && Date.now() - last >= timeoutMs;
};

// onTimeout(lastActivityMs) runs once when the idle limit is reached.
// Returns { secondsLeft, stayActive }: secondsLeft is null normally, and counts
// down during the final warning minute; stayActive() cancels the warning.
export const useIdleLogout = (enabled, onTimeout, timeoutMs = IDLE_TIMEOUT_MS) => {
  const [secondsLeft, setSecondsLeft] = useState(null);
  const warningRef = useRef(false);
  const firedRef = useRef(false);
  const onTimeoutRef = useRef(onTimeout);

  useEffect(() => {
    onTimeoutRef.current = onTimeout;
  }, [onTimeout]);

  useEffect(() => {
    if (!enabled) return undefined;

    firedRef.current = false;
    warningRef.current = false;
    if (getLastActivity() === null) markActivity();

    let lastWrite = 0;
    const onActivity = () => {
      // Once the warning is showing, only the "Stay signed in" button counts —
      // so a bump of the mouse by someone walking past can't silently cancel it.
      if (warningRef.current) return;
      const now = Date.now();
      if (now - lastWrite < 1000) return;
      lastWrite = now;
      markActivity();
    };

    const tick = () => {
      if (firedRef.current) return;
      const last = getLastActivity() ?? Date.now();
      const idle = Date.now() - last;
      if (idle >= timeoutMs) {
        firedRef.current = true;
        onTimeoutRef.current(last);
        return;
      }
      if (idle >= timeoutMs - IDLE_WARNING_MS) {
        warningRef.current = true;
        setSecondsLeft(Math.ceil((timeoutMs - idle) / 1000));
      } else {
        warningRef.current = false;
        setSecondsLeft(null);
      }
    };

    ACTIVITY_EVENTS.forEach(e => window.addEventListener(e, onActivity, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', tick);
    const id = setInterval(tick, 1000);

    return () => {
      ACTIVITY_EVENTS.forEach(e => window.removeEventListener(e, onActivity, { capture: true }));
      document.removeEventListener('visibilitychange', tick);
      clearInterval(id);
    };
  }, [enabled, timeoutMs]);

  const stayActive = useCallback(() => {
    warningRef.current = false;
    markActivity();
    setSecondsLeft(null);
  }, []);

  return { secondsLeft, stayActive };
};
