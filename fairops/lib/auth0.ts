import { Auth0Client } from '@auth0/nextjs-auth0/server';
import * as jose from 'jose';
import { ROLES_CLAIM, rolesFromIdToken } from './roles';

export const auth0 = new Auth0Client({
  beforeSessionSaved: async (session, idToken) => {
    if (!idToken) return session;
    try {
      session.user[ROLES_CLAIM] = rolesFromIdToken(jose.decodeJwt(idToken));
    } catch {
      session.user[ROLES_CLAIM] = [];
    }
    return session;
  },
});
