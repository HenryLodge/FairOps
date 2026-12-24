import { ApiError, GoogleGenAI } from '@google/genai';
import { NextResponse } from 'next/server';
import { GEMINI_KEY_HEADER, GEMINI_KEY_REQUIRED, GEMINI_KEY_REJECTED, isPlausibleGeminiKey } from './geminiKeyShared';

/**
 * Server-side handling of "bring your own Gemini key".
 *
 * The caller's key arrives in a request header, is used for that one request,
 * and is never stored or logged.
 *
 * GEMINI_API_KEY (the server's own key) is only used in local development, or
 * when ALLOW_SHARED_GEMINI_KEY=true. A public deployment therefore never spends
 * its owner's money by accident.
 */

function sharedKey(): string | null {
  const allowed =
    process.env.NODE_ENV !== 'production' ||
    process.env.ALLOW_SHARED_GEMINI_KEY === 'true';
  return (allowed && process.env.GEMINI_API_KEY?.trim()) || null;
}

type ClientResult =
  | { genai: GoogleGenAI; errorResponse: null }
  | { genai: null; errorResponse: NextResponse };

/** Build a Gemini client for this request, or the error response to return. */
export function getGeminiClient(request: Request): ClientResult {
  const userKey = request.headers.get(GEMINI_KEY_HEADER)?.trim();

  if (userKey && !isPlausibleGeminiKey(userKey)) {
    return { genai: null, errorResponse: keyRejectedResponse() };
  }

  const apiKey = userKey || sharedKey();
  if (!apiKey) {
    return {
      genai: null,
      errorResponse: NextResponse.json(
        {
          error: 'Connect your Gemini API key in Settings to use AI features.',
          code: GEMINI_KEY_REQUIRED,
        },
        { status: 400 },
      ),
    };
  }

  return { genai: new GoogleGenAI({ apiKey }), errorResponse: null };
}

function keyRejectedResponse() {
  return NextResponse.json(
    {
      error: 'Google rejected your Gemini API key. Check that it is correct and still active.',
      code: GEMINI_KEY_REJECTED,
    },
    { status: 400 },
  );
}

/**
 * Turn an error thrown by the Gemini SDK into a readable response.
 * Returns null when the error did not come from Gemini.
 */
export function geminiErrorResponse(err: unknown, tag: string): NextResponse | null {
  if (!(err instanceof ApiError)) return null;

  // Log only the status: the raw error can carry request details.
  console.error(`[${tag}] Gemini error, status ${err.status}`);

  if (
    err.status === 401 ||
    err.status === 403 ||
    (err.status === 400 && /api[ _]key/i.test(err.message))
  ) {
    return keyRejectedResponse();
  }
  if (err.status === 429) {
    return NextResponse.json(
      {
        error:
          'Your Gemini key has hit its limit. Layout images have no free tier, so check that billing is turned on for the key in Google AI Studio.',
      },
      { status: 429 },
    );
  }
  if (err.status === 404) {
    return NextResponse.json(
      { error: 'This Gemini model is not available for your key.' },
      { status: 502 },
    );
  }
  return NextResponse.json(
    { error: 'Gemini could not complete the request. Please try again.' },
    { status: 502 },
  );
}
