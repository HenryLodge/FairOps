'use client';

import { useEffect } from 'react';
import * as Sentry from '@sentry/nextjs';

/** Shown when the whole page fails to render. It replaces the root layout, so it styles itself. */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', padding: '4rem 1.5rem', textAlign: 'center' }}>
        <h1>Something went wrong</h1>
        <p>Please try again. If it keeps happening, come back later.</p>
        <button type="button" onClick={() => window.location.reload()}>
          Reload page
        </button>
      </body>
    </html>
  );
}
