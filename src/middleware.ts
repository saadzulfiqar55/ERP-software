import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Next.js Zero-Trust Boundary Middleware
 * Applies hardened security headers (CSP/Frame/Sniffing) to all routes.
 * Note: Per ERP Architecture Checklist Section 3, actual RBAC/ABAC authorization
 * is enforced inside the Domain Service & Data Access Layer on every mutation.
 */
export function middleware(request: NextRequest) {
  const response = NextResponse.next();

  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()"
  );
  response.headers.set("X-ERP-Tenant-Boundary", "STACKLYRA_MULTI_TENANT_RLS");

  // Attach request path metadata for audit tracing
  if (request.nextUrl.pathname.startsWith("/api/")) {
    response.headers.set("Cache-Control", "no-store, max-age=0");
  }

  // Platform console: never cached, indexed, framed, or leaked via the Referer header.
  const path = request.nextUrl.pathname;
  if (path === "/platform-admin" || path.startsWith("/platform-admin/") || path.startsWith("/api/platform/")) {
    response.headers.set("Cache-Control", "no-store, max-age=0");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    response.headers.set("Cross-Origin-Opener-Policy", "same-origin");
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
