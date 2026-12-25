import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

// The Content-Security-Policy header is set in proxy.ts, because it changes per request.
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // OpenStreetMap's tile servers require a referrer, so do not use "no-referrer".
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  // Use fairops as workspace root so Turbopack doesn't warn about multiple lockfiles
  turbopack: { root: process.cwd() },
  // Native .node addons must be loaded at runtime, not bundled
  serverExternalPackages: ['@napi-rs/canvas'],
  headers: async () => [{ source: "/:path*", headers: securityHeaders }],
};

export default withSentryConfig(nextConfig, {
  silent: true,
  telemetry: false,
  // Readable stack traces in Sentry. Optional: needs all three values at build time.
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
});
