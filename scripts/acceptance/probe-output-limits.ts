/**
 * Probes Vertex for each Gemini model's real output-token ceiling.
 * Sends maxOutputTokens far above any plausible limit; Vertex answers 400 with
 * the supported range. Also reads the publisher-model metadata endpoint.
 * Prints only model ids, HTTP status and the provider's limit text.
 */
import { config } from "dotenv";

config({ path: ".env.local" });

import {
  getVertexProjectId,
  getVertexWifAccessToken,
} from "../../lib/ai/vertex-auth";

async function main() {
  const token = await getVertexWifAccessToken();
  const project = getVertexProjectId();
  if (!project) {
    throw new Error("project missing");
  }
  const out: Record<string, unknown> = {};
  for (const model of ["gemini-4-hydrogen", "gemini-4-neon"]) {
    const meta = await fetch(
      `https://aiplatform.googleapis.com/v1beta1/publishers/google/models/${model}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "x-goog-user-project": project,
        },
      }
    );
    const metaText = await meta.text();
    const limitsInMeta = metaText.match(
      /"(?:inputTokenLimit|outputTokenLimit|maxOutputTokens|max_output_tokens)"\s*:\s*\d+/g
    );
    const url = `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(project)}/locations/global/publishers/google/models/${model}:generateContent`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "Say ok." }] }],
        generationConfig: { maxOutputTokens: 10_000_000 },
      }),
    });
    const body = await res.text();
    const msg = (body.match(/"message"\s*:\s*"([^"]+)"/)?.[1] ?? "").slice(
      0,
      300
    );
    out[model] = {
      metadataStatus: meta.status,
      limitsInMetadata: limitsInMeta ?? [],
      probeStatus: res.status,
      providerMessage: msg,
    };
  }
  console.log(JSON.stringify(out, null, 2));
}

main().catch((e) => {
  console.error("probe failed:", e instanceof Error ? e.message : String(e));
  process.exit(1);
});
