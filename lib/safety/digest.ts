import { createHash } from "node:crypto";

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    const sorted: Record<string, unknown> = {};
    for (const [k, v] of entries) {
      sorted[k] = canonicalize(v);
    }
    return sorted;
  }
  return value;
}

/** SHA-256 over the tool name + canonical input: the action's identity. */
export function computeActionDigest(toolName: string, input: unknown): string {
  const payload = JSON.stringify({
    tool: toolName,
    input: canonicalize(input),
  });
  return createHash("sha256").update(payload, "utf8").digest("hex");
}
