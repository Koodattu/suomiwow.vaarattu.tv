import { NextResponse, type NextRequest } from "next/server";

/** Tells the Forever layout which page it renders, so it can load that page's data: layouts get no URL from Next. */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-forever-url", `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/forever", "/forever/:path*"] };
