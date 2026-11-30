"use client";

import { Analytics, type BeforeSendEvent } from "@vercel/analytics/next";

/**
 * Vercel Web Analytics, with privacy filtering:
 * - the platform console (/platform-admin) is never tracked;
 * - query strings are dropped, so sign-in links like /?workspace=bilal-traders don't
 *   send a customer's workspace ID to analytics.
 */
function scrub(event: BeforeSendEvent): BeforeSendEvent | null {
  try {
    const url = new URL(event.url);
    if (url.pathname.startsWith("/platform-admin")) return null;
    url.search = "";
    url.hash = "";
    return { ...event, url: url.toString() };
  } catch {
    return null;
  }
}

export function SiteAnalytics() {
  return <Analytics beforeSend={scrub} />;
}
