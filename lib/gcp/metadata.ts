/**
 * Google Cloud metadata server helpers. On Cloud Run the service account's
 * credentials come from here (no keys, no Vercel OIDC). Never logged.
 */
const METADATA_BASE =
  "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default";

let cached: { token: string; expiresAtMs: number } | null = null;

/** True when running on Cloud Run (set by the platform). */
export function isCloudRun(
  env: Record<string, string | undefined> = process.env
) {
  return Boolean(env.K_SERVICE);
}

export async function getMetadataAccessToken(
  fetcher: typeof fetch = fetch
): Promise<string> {
  const now = Date.now();
  if (cached && cached.expiresAtMs - now > 120_000) {
    return cached.token;
  }
  const res = await fetcher(`${METADATA_BASE}/token`, {
    headers: { "Metadata-Flavor": "Google" },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw Object.assign(new Error(`gcp_metadata_token_${res.status}`), {
      statusCode: res.status,
    });
  }
  const json = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!json.access_token) {
    throw new Error("gcp_metadata_token_empty");
  }
  cached = {
    token: json.access_token,
    expiresAtMs: now + (json.expires_in ?? 3600) * 1000,
  };
  return json.access_token;
}

export function clearMetadataTokenCacheForTests() {
  cached = null;
}
