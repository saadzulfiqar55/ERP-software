const MAX_SANITIZE_DEPTH = 32;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Zero-Trust Boundary Validation & Payload Sanitizer
 * Strips operator keys ('$...', 'a.b') and prototype-pollution keys
 * ('__proto__', 'constructor', 'prototype') with bounded recursion depth.
 */
export function sanitizeNoSqlPayload<T>(input: T, depth = 0): T {
  if (depth > MAX_SANITIZE_DEPTH) {
    throw new Error("Validation Error: Request payload exceeds maximum nesting depth.");
  }
  if (input === null || input === undefined) {
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeNoSqlPayload(item, depth + 1)) as unknown as T;
  }
  if (typeof input === "object") {
    const clean: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(key) || key.startsWith("$") || key.includes(".")) {
        continue;
      }
      clean[key] = sanitizeNoSqlPayload(value, depth + 1);
    }
    return clean as T;
  }
  return input;
}

export function assertNonEmptyString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Validation Error: "${fieldName}" must be a non-empty string.`);
  }
  return value.trim();
}

export function assertNonNegativeNumber(value: unknown, fieldName: string): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`Validation Error: "${fieldName}" must be a non-negative number.`);
  }
  return num;
}
