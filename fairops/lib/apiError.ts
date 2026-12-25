import * as Sentry from '@sentry/nextjs';
import { after, NextResponse } from 'next/server';

type DbError = { code?: string; message?: string };

/** Postgres codes for a value the database refuses (bad format, out of range, failed CHECK). */
const INVALID_VALUE_CODES = new Set(['22003', '22007', '22008', '22P02', '23502', '23514']);
const UNIQUE_VIOLATION = '23505';

/** True when a write broke the named unique index. */
export function isDuplicate(error: DbError | null, indexName: string): boolean {
  return error?.code === UNIQUE_VIOLATION && !!error.message?.includes(indexName);
}

/**
 * Log an error, and send it to Sentry when NEXT_PUBLIC_SENTRY_DSN is set.
 * Database errors are reduced to code and message, because `details` can hold row data.
 */
export function reportError(area: string, err: unknown, extra?: Record<string, unknown>) {
  let error: Error;
  if (err instanceof Error) {
    error = err;
  } else {
    const { code, message } = (err ?? {}) as DbError;
    error = new Error(`${message ?? 'Unknown error'}${code ? ` (code ${code})` : ''}`);
  }

  console.error(`[${area}]`, error, extra ?? '');
  Sentry.captureException(error, { tags: { area }, extra });
  // Serverless functions can stop right after responding, so finish sending first.
  after(async () => {
    await Sentry.flush(2000);
  });
}

/** Report an error and return a response that reveals nothing internal. */
export function serverError(area: string, err: unknown, publicMessage: string): NextResponse {
  reportError(area, err);
  return NextResponse.json({ error: publicMessage }, { status: 500 });
}

/** Like serverError, but a value the database refused is the caller's mistake (400). */
export function dbErrorResponse(area: string, err: DbError, publicMessage: string): NextResponse {
  if (err.code && INVALID_VALUE_CODES.has(err.code)) {
    return NextResponse.json(
      { error: 'One of the values is missing or not allowed.' },
      { status: 400 },
    );
  }
  return serverError(area, err, publicMessage);
}
