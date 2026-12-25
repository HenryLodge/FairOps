/**
 * Error reporting, used by both the server and the browser. It does nothing
 * unless NEXT_PUBLIC_SENTRY_DSN is set. Only errors are sent: no performance
 * traces, session recordings or logs.
 */
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

// Sentry collects much of this by default. Our request headers carry users' Gemini
// keys, and bodies carry chats and wallet addresses, so none of it may be sent.
export const sentryOptions = {
  dsn,
  enabled: Boolean(dsn),
  maxBreadcrumbs: 0,
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    genAI: { inputs: false, outputs: false },
  },
};
