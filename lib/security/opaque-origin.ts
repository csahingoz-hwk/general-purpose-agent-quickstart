/**
 * Requests from an opaque origin carry `Origin: null`. The app itself never
 * sends one: its pages are same-origin and webhooks/cron callers are servers
 * that send no Origin header. The usual sender is a sandboxed frame — such
 * as an HTML artifact preview (`sandbox="allow-scripts"`, no same-origin).
 *
 * Chromium does not attach the app's SameSite=Lax cookies to those requests,
 * but WebKit (Safari) does for the same host. CORS stops the frame from
 * reading the answer, yet a "simple" POST would still run with the owner's
 * session. So every `/api/*` request with `Origin: null` is refused before
 * it reaches a route.
 */
export function isOpaqueOriginApiRequest(
  pathname: string,
  originHeader: string | null | undefined
): boolean {
  if (!(pathname.startsWith("/api/") || pathname.includes("/api/"))) {
    return false;
  }
  return (originHeader ?? "").trim().toLowerCase() === "null";
}
