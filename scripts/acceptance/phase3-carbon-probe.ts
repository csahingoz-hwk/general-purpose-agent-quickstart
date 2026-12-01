/**
 * Phase 3: one tiny text request to gemini-4-carbon (and Hydrogen for
 * comparison) through the dev OIDC → WIF path. Prints HTTP status, the
 * reported output-token limit errors (if any) and the reply length only.
 */
import { config } from "dotenv";

config({ path: ".env.local" });

import {
  getVertexProjectId,
  getVertexWifAccessToken,
} from "../../lib/ai/vertex-auth";

async function call(model: string, maxOutputTokens: number) {
  const project = getVertexProjectId();
  const token = await getVertexWifAccessToken();
  const res = await fetch(
    `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(project ?? "")}/locations/global/publishers/google/models/${model}:generateContent`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "Reply with: ok" }] }],
        generationConfig: { maxOutputTokens },
      }),
    }
  );
  const body = await res.text();
  const reply = (() => {
    try {
      const j = JSON.parse(body);
      return (
        j?.candidates?.[0]?.content?.parts
          ?.map((p: { text?: string }) => p.text ?? "")
          .join("") ??
        j?.error?.message ??
        ""
      );
    } catch {
      return body.slice(0, 200);
    }
  })();
  console.log(
    `${new Date().toISOString()} ${model} max=${maxOutputTokens} -> ${res.status} ${String(reply).slice(0, 240)}`
  );
}

async function main() {
  await call("gemini-4-carbon", 256);
  await call("gemini-4-carbon", 65_537);
}
main().catch((e) => {
  console.error("probe failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
