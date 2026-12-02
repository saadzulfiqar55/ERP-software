import { NextResponse } from "next/server";
import { getReadyDatabase } from "@/lib/db";
import { runQuery, SCHEMA_VERSION } from "@/lib/postgres";
import { ERP_VERSION_TAG } from "@/lib/version";

export const dynamic = "force-dynamic";

const HEALTH_CACHE_TTL_MS = 5_000;

interface CachedHealthResult {
  expiresAt: number;
  status: number;
  body: Record<string, unknown>;
}

let cachedHealth: CachedHealthResult | null = null;
let inFlightCheck: Promise<CachedHealthResult> | null = null;

async function runHealthProbe(): Promise<CachedHealthResult> {
  const startedAt = Date.now();
  try {
    const sql = await getReadyDatabase();
    await runQuery(sql, "SELECT 1 AS ok");
    const entry: CachedHealthResult = {
      expiresAt: Date.now() + HEALTH_CACHE_TTL_MS,
      status: 200,
      body: {
        ok: true,
        service: "stacklyra-erp",
        version: ERP_VERSION_TAG,
        schemaVersion: SCHEMA_VERSION,
        db: "connected",
        latencyMs: Date.now() - startedAt,
      },
    };
    cachedHealth = entry;
    return entry;
  } catch {
    const entry: CachedHealthResult = {
      expiresAt: Date.now() + HEALTH_CACHE_TTL_MS,
      status: 503,
      body: {
        ok: false,
        service: "stacklyra-erp",
        version: ERP_VERSION_TAG,
        db: "unavailable",
        latencyMs: Date.now() - startedAt,
      },
    };
    cachedHealth = entry;
    return entry;
  }
}

/**
 * GET /api/health
 * Lightweight operational health probe for uptime monitors, desktop apps, and load balancers.
 * Coalesces concurrent checks and caches the DB ping for 5 seconds to prevent connection-pool storms.
 * Never exposes database URIs, credentials, or tenant details.
 */
export async function GET() {
  const now = Date.now();
  if (cachedHealth && now < cachedHealth.expiresAt) {
    return NextResponse.json(
      { ...cachedHealth.body, cached: true },
      {
        status: cachedHealth.status,
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  }

  if (!inFlightCheck) {
    inFlightCheck = runHealthProbe().finally(() => {
      inFlightCheck = null;
    });
  }

  const result = await inFlightCheck;
  return NextResponse.json(
    { ...result.body, cached: false },
    {
      status: result.status,
      headers: { "Cache-Control": "no-store, max-age=0" },
    }
  );
}
