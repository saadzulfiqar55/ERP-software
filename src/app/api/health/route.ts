import { NextResponse } from "next/server";
import { getReadyDatabase } from "@/lib/db";
import { runQuery, SCHEMA_VERSION } from "@/lib/postgres";
import { ERP_VERSION_TAG } from "@/lib/version";

export const dynamic = "force-dynamic";

/**
 * GET /api/health
 * Lightweight operational health probe for uptime monitors & load balancers.
 * Never exposes database URIs, credentials, or tenant details.
 */
export async function GET() {
  const startedAt = Date.now();
  try {
    const sql = await getReadyDatabase();
    await runQuery(sql, "SELECT 1 AS ok");
    return NextResponse.json(
      {
        ok: true,
        service: "stacklyra-erp",
        version: ERP_VERSION_TAG,
        schemaVersion: SCHEMA_VERSION,
        db: "connected",
        latencyMs: Date.now() - startedAt,
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  } catch {
    return NextResponse.json(
      {
        ok: false,
        service: "stacklyra-erp",
        version: ERP_VERSION_TAG,
        db: "unavailable",
        latencyMs: Date.now() - startedAt,
      },
      {
        status: 503,
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  }
}
