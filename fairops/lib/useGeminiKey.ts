'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useUser } from '@auth0/nextjs-auth0/client';
import { GEMINI_KEY_HEADER } from './geminiKeyShared';

const CHANGE_EVENT = 'gemini-key-change';

function subscribe(onChange: () => void) {
  window.addEventListener('storage', onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

/**
 * The signed-in user's own Gemini key, kept in this browser's localStorage.
 * Stored per Auth0 user so people sharing a browser never use each other's key.
 */
export function useGeminiKey() {
  const { user, isLoading } = useUser();
  const storageKey = user?.sub ? `geminiKey_${user.sub}` : null;

  const apiKey = useSyncExternalStore(
    subscribe,
    () => {
      if (!storageKey) return null;
      try {
        return localStorage.getItem(storageKey);
      } catch {
        return null;
      }
    },
    () => null,
  );

  /** Returns false if the browser refused to store the key. */
  const saveKey = useCallback(
    (key: string): boolean => {
      if (!storageKey) return false;
      try {
        localStorage.setItem(storageKey, key);
      } catch {
        return false;
      }
      window.dispatchEvent(new Event(CHANGE_EVENT));
      return true;
    },
    [storageKey],
  );

  const removeKey = useCallback(() => {
    if (!storageKey) return;
    try {
      localStorage.removeItem(storageKey);
    } catch {
      /* storage unavailable, so nothing was saved */
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }, [storageKey]);

  /** Headers to add to AI requests. */
  const keyHeaders = useMemo(
    (): Record<string, string> => {
      if (!apiKey) return {};
      return { [GEMINI_KEY_HEADER]: apiKey };
    },
    [apiKey],
  );

  return { apiKey, keyHeaders, saveKey, removeKey, isLoading };
}
