import { NextResponse, type NextRequest } from "next/server";
import { auth0 } from "./lib/auth0";
import { buildCsp } from "./lib/csp";

export async function proxy(request: NextRequest) {
  const authResponse = await auth0.middleware(request);

  // Auth0 answered the request itself (login, callback, logout).
  if (authResponse.headers.get("x-middleware-next") !== "1") return authResponse;

  // Next.js reads the nonce from this request header and adds it to its own scripts.
  const csp = buildCsp(crypto.randomUUID());
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });

  // Keep what Auth0 set, such as the refreshed session cookie.
  authResponse.headers.forEach((value, key) => {
    if (key !== "set-cookie" && !key.startsWith("x-middleware-")) response.headers.set(key, value);
  });
  for (const cookie of authResponse.cookies.getAll()) response.cookies.set(cookie);

  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, sitemap.xml, robots.txt (metadata files)
     */
    "/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt).*)",
  ],
};
