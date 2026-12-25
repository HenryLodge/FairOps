/**
 * Roles can come from Auth0 as a custom claim, or from the `profiles` table
 * (chosen on the setup page). The claim is optional.
 */
export type AppRole = 'organizer' | 'vendor';

const DEFAULT_ROLES_CLAIM = 'https://fair-ops.vercel.app/roles';
const configuredClaim = process.env.AUTH0_ROLES_CLAIM?.trim();

/** Key used for roles in the session. Set AUTH0_ROLES_CLAIM to match your Auth0 Action. */
export const ROLES_CLAIM = configuredClaim || DEFAULT_ROLES_CLAIM;

function onlyKnownRoles(value: unknown): AppRole[] {
  if (!Array.isArray(value)) return [];
  return value.filter((r): r is AppRole => r === 'organizer' || r === 'vendor');
}

/** Roles from a freshly issued ID token. */
export function rolesFromIdToken(payload: Record<string, unknown>): AppRole[] {
  if (payload[ROLES_CLAIM] !== undefined || configuredClaim) {
    return onlyKnownRoles(payload[ROLES_CLAIM]);
  }
  // No claim configured: accept any namespace, so existing Auth0 Actions keep working.
  const key = Object.keys(payload).find((k) => k.endsWith('/roles'));
  return key ? onlyKnownRoles(payload[key]) : [];
}

/** Roles saved in the user's session. */
export function rolesFromSession(user: Record<string, unknown>): AppRole[] {
  return onlyKnownRoles(user[ROLES_CLAIM]);
}
