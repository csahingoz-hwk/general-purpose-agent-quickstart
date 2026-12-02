import { type NextRequest, NextResponse } from "next/server";
import { getToken } from "next-auth/jwt";
import { isOwnerIdentity } from "./lib/access-policy";
import { isOpaqueOriginApiRequest } from "./lib/security/opaque-origin";

function isInstallAsset(pathname: string) {
  return (
    pathname.endsWith("/manifest.webmanifest") ||
    pathname.endsWith("/apple-touch-icon.png") ||
    pathname.includes("/icons/")
  );
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/ping") {
    return new Response("pong");
  }
  // Sandboxed HTML previews have an opaque origin; never let them call the API
  // (WebKit attaches the session cookie to such requests).
  if (isOpaqueOriginApiRequest(pathname, request.headers.get("origin"))) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  // Home-screen install fetches these without an app session.
  if (isInstallAsset(pathname)) {
    return NextResponse.next();
  }
  // These endpoints enforce their own policy, including disabled guest/cron routes.
  if (
    pathname === "/api/auth" ||
    pathname.startsWith("/api/auth/") ||
    pathname === "/api/cron/tick" ||
    (request.method === "POST" && pathname === "/api/tasks/run") ||
    pathname === "/api/telegram-webhook" ||
    // Phase 5: preview/dev-only routing self-test; 404 in production and
    // HMAC-signed with MAC_BRIDGE_SECRET (path-bound, skew, nonce).
    (request.method === "POST" &&
      pathname === "/api/internal/routing-selftest") ||
    (request.method === "POST" && pathname.startsWith("/api/webhooks/")) ||
    (request.method === "GET" &&
      /^\/share\/[a-zA-Z0-9_-]{24,128}$/.test(pathname))
  ) {
    return NextResponse.next();
  }
  const token = await getToken({
    req: request,
    secret: process.env.AUTH_SECRET,
    secureCookie: request.nextUrl.protocol === "https:",
  });
  const owner = isOwnerIdentity(token);
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  if (pathname === "/login") {
    return owner
      ? NextResponse.redirect(new URL(`${base}/`, request.url))
      : NextResponse.next();
  }
  if (!owner) {
    if (pathname.startsWith("/api/") || pathname.includes("/api/")) {
      return Response.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.redirect(new URL(`${base}/login`, request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|manifest.webmanifest|apple-touch-icon.png|icons/).*)",
  ],
};
