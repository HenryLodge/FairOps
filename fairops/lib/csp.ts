/** Hosts that profile pictures from Auth0's common login providers load from. */
const AVATAR_HOSTS = [
  'https://*.gravatar.com',
  'https://*.wp.com',
  'https://cdn.auth0.com',
  'https://*.googleusercontent.com',
  'https://avatars.githubusercontent.com',
];

const MAP_TILE_HOSTS = ['https://*.tile.openstreetmap.org', 'https://server.arcgisonline.com'];

function originOf(url: string | undefined): string | null {
  try {
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
}

/** Solana uses HTTPS for requests and a WebSocket on the same host for confirmations. */
function solanaOrigins(): string[] {
  const origin = originOf(process.env.NEXT_PUBLIC_SOLANA_RPC_URL) ?? 'https://api.testnet.solana.com';
  const { protocol, hostname, port } = new URL(origin);
  const wsProtocol = protocol === 'https:' ? 'wss:' : 'ws:';
  // web3.js uses the next port up for WebSockets when the RPC URL names a port.
  const wsPort = port ? `:${Number(port) + 1}` : '';
  return [origin, `${wsProtocol}//${hostname}${wsPort}`];
}

/**
 * Content Security Policy. Organizers' Gemini keys live in the browser, so the
 * goal is that injected scripts cannot run, and that the page can only send
 * data to the hosts listed here.
 */
export function buildCsp(nonce: string): string {
  const isDev = process.env.NODE_ENV === 'development';
  const sentryOrigin = originOf(process.env.NEXT_PUBLIC_SENTRY_DSN);

  const directives: Record<string, string[]> = {
    'default-src': ["'self'"],
    // React needs eval for its error overlay in development only.
    'script-src': ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(isDev ? ["'unsafe-eval'"] : [])],
    // The UI and Leaflet use inline style attributes, which nonces cannot cover.
    // The Solana wallet popup's stylesheet loads its font from Google Fonts.
    'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
    'img-src': ["'self'", 'data:', 'blob:', ...MAP_TILE_HOSTS, ...AVATAR_HOSTS],
    'font-src': ["'self'", 'https://fonts.gstatic.com'],
    'connect-src': [
      "'self'",
      'https://nominatim.openstreetmap.org',
      ...solanaOrigins(),
      'ws://localhost:*', // Solana mobile wallets on Android
      ...(sentryOrigin ? [sentryOrigin] : []),
    ],
    'worker-src': ["'self'", 'blob:'],
    'frame-src': ["'none'"],
    'object-src': ["'none'"],
    'base-uri': ["'self'"],
    'form-action': ["'self'"],
    'frame-ancestors': ["'none'"],
  };

  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(' ')}`)
    .join('; ');
}
