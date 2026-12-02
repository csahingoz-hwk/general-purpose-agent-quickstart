/**
 * Vertex AI endpoints per location (Google Cloud "locations" doc for the
 * Gemini Enterprise Agent Platform / Vertex AI):
 *
 * - `global`             -> https://aiplatform.googleapis.com
 * - multi-region `us`    -> https://aiplatform.us.rep.googleapis.com
 * - multi-region `eu`    -> https://aiplatform.eu.rep.googleapis.com
 * - regional, e.g. `us-central1` -> https://us-central1-aiplatform.googleapis.com
 *
 * The path always carries the same location: `/locations/<loc>/`.
 * (`us-aiplatform.googleapis.com` / `eu-aiplatform.googleapis.com` do not
 * exist; the multi-regions use the `.rep.` hosts.) Pure module: safe for
 * every caller (chat adapter, grounded news, voice STT, media, Live voice).
 */

export type VertexMultiRegion = "us" | "eu";
export type VertexTextLocation = "global" | VertexMultiRegion;

const REGIONAL_RE = /^[a-z]+-[a-z]+\d+$/;

/** True for a regional location id such as `us-central1` or `europe-west4`. */
export function isRegionalVertexLocation(loc: string): boolean {
  return REGIONAL_RE.test(loc);
}

/** HTTPS origin (no trailing slash) for a Vertex location. */
export function vertexHostForLocation(location: string): string {
  return `https://${vertexHostnameForLocation(location)}`;
}

/** Bare hostname for a Vertex location (also used for `wss://`). */
export function vertexHostnameForLocation(location: string): string {
  const loc = location.trim().toLowerCase();
  if (loc === "" || loc === "global") {
    return "aiplatform.googleapis.com";
  }
  if (loc === "us" || loc === "eu") {
    return `aiplatform.${loc}.rep.googleapis.com`;
  }
  if (isRegionalVertexLocation(loc)) {
    return `${loc}-aiplatform.googleapis.com`;
  }
  throw new Error("invalid_vertex_location");
}

/**
 * Location for Gemini 4 text calls: `GOOGLE_VERTEX_LOCATION` when it is
 * `global`, `us` or `eu`; anything else (unset, regional such as
 * `europe-west2`, junk) is `global`. Gemini 4 text models are served on the
 * global and multi-region endpoints, not on single regions.
 */
export function resolveVertexTextLocation(
  raw: string | undefined = process.env.GOOGLE_VERTEX_LOCATION
): VertexTextLocation {
  const clean = (raw ?? "").trim().toLowerCase();
  return clean === "us" || clean === "eu" ? clean : "global";
}

/**
 * Quick failover locations for a Gemini text call after a 429/503 on the
 * primary location (`GOOGLE_VERTEX_FAILOVER_LOCATIONS`, comma-separated;
 * default `us`; set it to an empty string to disable). Only `global`, `us`
 * and `eu` are accepted; the primary location is never repeated. At most
 * ONE location is returned: one quick retry, then the cross-provider chain.
 */
export function resolveVertexFailoverLocations(
  primary: VertexTextLocation,
  raw: string | undefined = process.env.GOOGLE_VERTEX_FAILOVER_LOCATIONS
): VertexTextLocation[] {
  const list = raw === undefined ? "us" : raw;
  const parsed = list
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(
      (s): s is VertexTextLocation =>
        (s === "global" || s === "us" || s === "eu") && s !== primary
    );
  return parsed.slice(0, 1);
}

/** Full `generateContent` / `streamGenerateContent` URL for a publisher model. */
export function vertexPublisherModelUrl(opts: {
  projectId: string;
  location: string;
  model: string;
  method: string;
  apiVersion?: "v1" | "v1beta1";
}): string {
  const loc = opts.location.trim().toLowerCase() || "global";
  return `${vertexHostForLocation(loc)}/${opts.apiVersion ?? "v1"}/projects/${encodeURIComponent(opts.projectId)}/locations/${loc}/publishers/google/models/${encodeURIComponent(opts.model)}:${opts.method}`;
}
