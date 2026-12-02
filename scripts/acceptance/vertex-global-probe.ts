/**
 * Phase 5 Layer 1 probe: ONE tiny generateContent call per Gemini 4 model
 * (Hydrogen, Neon) on the global endpoint, through the same URL builder the
 * app uses (vertexGenerateUrl). Prints model, HTTP status, latency, the host
 * + location of the URL, and for errors ONLY the safe structured fields of
 * Google's error body (status, reason, quota metric / limit / dimensions).
 * Never prints tokens, the project id or the full body.
 *
 *   pnpm exec tsx scripts/acceptance/vertex-global-probe.ts [--locations=global,us,eu] [--models=a,b]
 */
import { config } from "dotenv";

config({ path: ".env.local" });

import { HYDROGEN, NEON } from "../../lib/ai/routing/catalog";
import {
  getVertexProjectId,
  getVertexWifAccessToken,
} from "../../lib/ai/vertex-auth";
import { vertexPublisherModelUrl } from "../../lib/ai/vertex-location";

type GoogleErrorBody = {
  error?: {
    code?: number;
    status?: string;
    message?: string;
    details?: Array<{
      "@type"?: string;
      reason?: string;
      domain?: string;
      metadata?: Record<string, string>;
      violations?: Array<{
        quotaMetric?: string;
        quotaId?: string;
        quotaDimensions?: Record<string, string>;
        quotaValue?: string;
        subject?: string;
      }>;
    }>;
  };
};

function safeErrorSummary(raw: string) {
  try {
    const body = JSON.parse(raw) as GoogleErrorBody;
    const err = body.error ?? {};
    const reasons: string[] = [];
    const quota: Record<string, unknown>[] = [];
    for (const d of err.details ?? []) {
      if (d.reason) {
        reasons.push(d.reason);
      }
      const md = d.metadata ?? {};
      if (md.quota_metric || md.quota_limit || md.quota_location) {
        quota.push({
          quota_metric: md.quota_metric,
          quota_limit: md.quota_limit,
          quota_location: md.quota_location,
          quota_limit_value: md.quota_limit_value,
          base_model: md.base_model,
        });
      }
      for (const v of d.violations ?? []) {
        quota.push({
          quotaMetric: v.quotaMetric,
          quotaId: v.quotaId,
          quotaDimensions: v.quotaDimensions,
          quotaValue: v.quotaValue,
        });
      }
    }
    // The message is Google's human text; keep a short, project-free excerpt.
    const message = (err.message ?? "")
      .replace(/projects\/[^/\s]+/g, "projects/…")
      .replace(/\b\d{6,}\b/g, "…")
      .slice(0, 240);
    return { status: err.status, reasons, quota, message };
  } catch {
    return { status: null, reasons: [], quota: [], message: "(non-JSON body)" };
  }
}

async function main() {
  const project = getVertexProjectId();
  if (!project) {
    throw new Error("GOOGLE_VERTEX_PROJECT_ID missing");
  }
  const token = await getVertexWifAccessToken();
  const argList = (name: string, fallback: string) =>
    (
      process.argv
        .find((a) => a.startsWith(`--${name}=`))
        ?.slice(name.length + 3) ?? fallback
    )
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  const locations = argList("locations", "global");
  const models = argList("models", `${NEON},${HYDROGEN}`);
  for (const location of locations) {
    for (const model of models) {
      const url = vertexPublisherModelUrl({
        projectId: project,
        location,
        model,
        method: "generateContent",
      });
      const parsed = new URL(url);
      const started = Date.now();
      const res = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Reply with: ok" }] }],
          generationConfig: {
            maxOutputTokens: 64,
            thinkingConfig: { thinkingLevel: "LOW" },
          },
        }),
        signal: AbortSignal.timeout(60_000),
      });
      const latencyMs = Date.now() - started;
      const raw = await res.text();
      const line: Record<string, unknown> = {
        at: new Date().toISOString(),
        model,
        host: parsed.host,
        location: parsed.pathname.match(/\/locations\/([^/]+)\//)?.[1],
        httpStatus: res.status,
        latencyMs,
      };
      if (res.ok) {
        try {
          const body = JSON.parse(raw) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string }> };
            }>;
            modelVersion?: string;
          };
          line.modelVersion = body.modelVersion;
          line.textPreview = (body.candidates?.[0]?.content?.parts ?? [])
            .map((p) => p.text ?? "")
            .join("")
            .slice(0, 40);
        } catch {
          line.textPreview = "(unparsed)";
        }
      } else {
        line.error = safeErrorSummary(raw);
      }
      console.log(JSON.stringify(line));
    }
  }
}

main().catch((e) => {
  console.error(
    "vertex-global-probe failed:",
    e instanceof Error ? e.name : "error"
  );
  process.exit(1);
});
