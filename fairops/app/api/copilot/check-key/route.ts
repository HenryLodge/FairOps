import { getSessionForApi } from '@/lib/auth';
import { CHAT_MODEL } from '@/lib/gemini';
import { geminiErrorResponse, getGeminiClient } from '@/lib/geminiKey';
import { GEMINI_KEY_HEADER } from '@/lib/geminiKeyShared';
import { NextResponse } from 'next/server';

/**
 * POST /api/copilot/check-key
 * Asks Google whether the caller's key works. Looks up a model's details,
 * which is free and generates nothing.
 */
export async function POST(request: Request) {
  const { auth } = await getSessionForApi();
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!auth.roles.includes('organizer')) {
    return NextResponse.json({ error: 'Organizer role required' }, { status: 403 });
  }
  if (!request.headers.get(GEMINI_KEY_HEADER)?.trim()) {
    return NextResponse.json({ error: 'No key provided' }, { status: 400 });
  }

  const { genai, errorResponse } = getGeminiClient(request);
  if (errorResponse) return errorResponse;

  try {
    await genai.models.get({ model: CHAT_MODEL });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const response = geminiErrorResponse(err, 'check-key');
    if (response) return response;
    console.error('[check-key] Could not reach Gemini');
    return NextResponse.json(
      { error: 'Could not reach Google to check the key. Please try again.' },
      { status: 502 },
    );
  }
}
