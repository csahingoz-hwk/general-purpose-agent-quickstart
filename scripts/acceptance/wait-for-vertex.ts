/**
 * Waits until Vertex Gemini answers a tiny request (no 429), polling every
 * 60 s for up to --max-min minutes (default 45). Exit 0 when available.
 * Prints timestamps and HTTP status only.
 */
import { config } from "dotenv";

config({ path: ".env.local" });

import {
  getVertexProjectId,
  getVertexWifAccessToken,
} from "../../lib/ai/vertex-auth";
import { vertexPublisherModelUrl } from "../../lib/ai/vertex-location";

const maxMin = Number(
  process.argv.find((a) => a.startsWith("--max-min="))?.slice(10) ?? "45"
);

async function main() {
  const project = getVertexProjectId();
  if (!project) {
    throw new Error("project missing");
  }
  const deadline = Date.now() + maxMin * 60_000;
  for (;;) {
    const token = await getVertexWifAccessToken();
    const res = await fetch(
      vertexPublisherModelUrl({
        projectId: project,
        location: "global",
        model: "gemini-4-hydrogen",
        method: "generateContent",
      }),
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "Say ok." }] }],
          generationConfig: {
            maxOutputTokens: 64,
            thinkingConfig: { thinkingLevel: "LOW" },
          },
        }),
      }
    );
    console.log(`${new Date().toISOString()} vertex probe ${res.status}`);
    if (res.ok) {
      return;
    }
    if (Date.now() > deadline) {
      process.exit(2);
    }
    await new Promise((r) => setTimeout(r, 60_000));
  }
}

main().catch((e) => {
  console.error("wait-for-vertex failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
