import { NextResponse, type NextRequest } from "next/server";

/**
 * Coinbase tokenized stocks are not offered to US persons, and neither is trading here.
 * US visitors can read the landing page, stats and docs; every trading surface and the gas sponsor are blocked.
 */
const BLOCKED = new Set(["US"]);
const OPEN_PATHS = ["/", "/stats", "/agents", "/unavailable", "/terms"];

export function proxy(request: NextRequest) {
  const country = request.headers.get("x-vercel-ip-country") ?? "";
  if (!BLOCKED.has(country)) return NextResponse.next();
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not available in your region." }, { status: 451 });
  }
  if (OPEN_PATHS.includes(pathname)) return NextResponse.next();
  return NextResponse.rewrite(new URL("/unavailable", request.url));
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|webp|ico|txt|woff2?)$).*)"],
};
