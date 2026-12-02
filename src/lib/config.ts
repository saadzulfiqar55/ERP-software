import { NextResponse } from "next/server";

/**
 * Centralized StackLyra ERP SaaS Domain, Cookie & CORS Configuration
 * Supports seamless transition between `app.stacklyra.com`, `erp.stacklyra.com`,
 * vanity workspace subdomains (`<slug>.erp.stacklyra.com`), and `stacklyra.com`.
 */

const DEFAULT_PROD_ORIGINS =
  "https://stacklyra.com,https://www.stacklyra.com,https://app.stacklyra.com,https://erp.stacklyra.com";
const DEFAULT_DEV_ORIGINS = `${DEFAULT_PROD_ORIGINS},http://localhost:3000`;

export const STACKLYRA_CONFIG = {
  productName: "StackLyra ERP",
  appUrl:
    process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://erp.stacklyra.com",
  legacyAppUrl: "https://app.stacklyra.com",
  marketingUrl:
    process.env.NEXT_PUBLIC_MARKETING_URL?.trim() || "https://stacklyra.com",
  cookieName: "stacklyra_session_jwt",
  legacyCookieName: "albarka_session_jwt",
  cookieDomain: process.env.COOKIE_DOMAIN?.trim() || undefined,
  // No fallback: the billing webhook refuses every request until a real secret is configured.
  billingWebhookSecret: process.env.BILLING_WEBHOOK_SECRET?.trim() || "",
  allowedCorsOrigins: (
    process.env.ALLOWED_CORS_ORIGINS ||
    (process.env.NODE_ENV === "production"
      ? DEFAULT_PROD_ORIGINS
      : DEFAULT_DEV_ORIGINS)
  )
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
};

export function isAllowedOrigin(origin: string): boolean {
  const clean = origin.trim();
  if (!clean) return false;
  if (STACKLYRA_CONFIG.allowedCorsOrigins.includes(clean)) {
    return true;
  }
  return /^https:\/\/([a-z0-9-]+\.)*stacklyra\.com$/i.test(clean);
}

export function buildSessionCookieOptions(maxAgeSeconds: number = 8 * 60 * 60) {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProd,
    path: "/",
    sameSite: "lax" as const,
    maxAge: maxAgeSeconds,
    ...(isProd && STACKLYRA_CONFIG.cookieDomain
      ? { domain: STACKLYRA_CONFIG.cookieDomain }
      : {}),
  };
}

export function buildClearCookieOptions() {
  const isProd = process.env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProd,
    path: "/",
    sameSite: "lax" as const,
    maxAge: 0,
    ...(isProd && STACKLYRA_CONFIG.cookieDomain
      ? { domain: STACKLYRA_CONFIG.cookieDomain }
      : {}),
  };
}

export function getCorsHeaders(requestOrigin?: string | null): Record<string, string> {
  const origin = requestOrigin?.trim() || "";
  const allowed = isAllowedOrigin(origin);

  const allowOrigin = allowed
    ? origin
    : STACKLYRA_CONFIG.allowedCorsOrigins[0] || "https://stacklyra.com";

  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, Idempotency-Key, X-Idempotency-Key, X-StackLyra-Signature, X-StackLyra-Timestamp, X-Tenant-Slug",
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin",
  };
}

/**
 * CSRF defense-in-depth for state-changing tenant API routes (POST/PUT/DELETE).
 * - Rejects cross-origin browser requests unless the Origin matches the request host
 *   or an explicitly allowed StackLyra origin.
 * - Rejects non-JSON Content-Type headers when an Origin header is present (blocking
 *   cross-origin simple-request form/text-plain CSRF).
 */
export function assertTenantMutationOrigin(request: Request): NextResponse | null {
  const origin = request.headers.get("origin")?.trim() || "";
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase() || "";
  const host = (
    request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    request.headers.get("host")?.trim() ||
    ""
  ).toLowerCase();

  if (origin) {
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
    }
    const sameHost = Boolean(host && parsed.host.toLowerCase() === host);
    const allowed = sameHost || isAllowedOrigin(origin);
    if (!allowed) {
      return NextResponse.json({ error: "Cross-origin request blocked." }, { status: 403 });
    }
    if (
      process.env.NODE_ENV === "production" &&
      parsed.protocol !== "https:" &&
      !sameHost
    ) {
      return NextResponse.json({ error: "HTTPS origin required." }, { status: 403 });
    }
    const contentType = request.headers.get("content-type")?.toLowerCase() || "";
    if (contentType && !contentType.includes("application/json")) {
      return NextResponse.json(
        { error: "Content-Type must be application/json." },
        { status: 415 }
      );
    }
  } else if (fetchSite === "cross-site") {
    return NextResponse.json({ error: "Cross-site request blocked." }, { status: 403 });
  }

  return null;
}
