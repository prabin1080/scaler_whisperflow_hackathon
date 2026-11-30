import { NextResponse, type NextRequest } from "next/server";
import { GATE_COOKIE, verifyGateToken } from "./lib/auth";

// Gates every page and API route behind the demo passcode, so a public URL
// can't spend API credit. /api/files is protected by its own signatures.
export async function proxy(request: NextRequest) {
  const secret = process.env.SESSION_SECRET || "";
  const ok = secret && (await verifyGateToken(secret, request.cookies.get(GATE_COOKIE)?.value));
  if (ok) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: { code: "UNAUTHORIZED", message: "Please enter the demo passcode first.", retryable: false } }, { status: 401 });
  }
  const url = request.nextUrl.clone();
  url.pathname = "/unlock";
  url.search = `?next=${encodeURIComponent(request.nextUrl.pathname + request.nextUrl.search)}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!unlock|api/unlock|api/files|_next/static|_next/image|favicon.ico|manifest.webmanifest|icon.svg).*)"],
};
