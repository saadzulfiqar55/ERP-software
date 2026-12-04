import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const IS_DEV = process.env.NODE_ENV !== "production";

const APP_CSP = [
  "default-src 'self'",
  IS_DEV
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://va.vercel-scripts.com"
    : "script-src 'self' 'unsafe-inline' https://va.vercel-scripts.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https:",
  "font-src 'self' data:",
  IS_DEV ? "connect-src 'self' https: ws: wss:" : "connect-src 'self' https:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const PLATFORM_CSP = [
  "default-src 'self'",
  IS_DEV
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  IS_DEV ? "connect-src 'self' ws: wss:" : "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

/**
 * Next.js 16 Zero-Trust Boundary Proxy
 * Applies hardened security headers (CSP, HSTS, Frame, Sniffing) to all routes.
 * RBAC/ABAC authorization is enforced inside the Domain Service & Data Access Layer on every mutation.
 */
export function proxy(request: NextRequest) {
  const response = NextResponse.next();

  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()"
  );
  response.headers.set("Content-Security-Policy", APP_CSP);
  if (process.env.NODE_ENV === "production") {
    response.headers.set(
      "Strict-Transport-Security",
      "max-age=63072000; includeSubDomains"
    );
  }

  const path = request.nextUrl.pathname;
  if (path.startsWith("/api/")) {
    response.headers.set("Cache-Control", "no-store, max-age=0");
  }

  // Platform console: never cached, indexed, framed, or leaked via Referer.
  if (
    path === "/platform-admin" ||
    path.startsWith("/platform-admin/") ||
    path.startsWith("/api/platform/")
  ) {
    response.headers.set("Cache-Control", "no-store, max-age=0");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Content-Security-Policy", PLATFORM_CSP);
    response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
