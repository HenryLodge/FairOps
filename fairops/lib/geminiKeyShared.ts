/** Names shared by the browser and the server for "bring your own Gemini key". */

export const GEMINI_KEY_HEADER = 'x-gemini-api-key';
export const GEMINI_KEY_REQUIRED = 'GEMINI_KEY_REQUIRED';
export const GEMINI_KEY_REJECTED = 'GEMINI_KEY_REJECTED';

/** True when an API error means the user should visit Settings to fix their key. */
export function isGeminiKeyProblem(code: string | undefined): boolean {
  return code === GEMINI_KEY_REQUIRED || code === GEMINI_KEY_REJECTED;
}

/** Cheap shape check (printable, no spaces); Google decides if the key is valid. */
export function isPlausibleGeminiKey(key: string): boolean {
  return /^[\x21-\x7E]{20,200}$/.test(key);
}
