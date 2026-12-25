import { getSessionForApi } from '@/lib/auth';
import { getProfileByAuth0Sub } from '@/lib/profile';
import { serverError } from '@/lib/apiError';
import { NextResponse } from 'next/server';

export async function GET() {
  try {
    const { auth } = await getSessionForApi();
    if (!auth) {
      return NextResponse.json(
        { error: 'Not authenticated' },
        { status: 401 }
      );
    }

    const profile = await getProfileByAuth0Sub(auth.user.sub);
    return NextResponse.json({ profile });
  } catch (err) {
    return serverError('GET /api/profile', err, 'Failed to load profile');
  }
}
