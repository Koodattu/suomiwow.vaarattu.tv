import { isIP } from "node:net";
import { validateEvent } from "@/lib/product-analytics";

const empty = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const { headers } = request;
  const mode = process.env.SUOMIWOW_ANALYTICS;
  const host = headers.get("host");
  const origin = headers.get("origin");
  const production = mode === "production" && host === "suomiwow.vaarattu.tv" && origin === "https://suomiwow.vaarattu.tv";
  if (!production) return empty(403);
  if (headers.get("dnt") === "1" || headers.get("sec-gpc") === "1") return empty(204);
  if (new URL(request.url).search || headers.get("content-type") !== "application/json") return empty(400);
  const bytes = Number(headers.get("content-length"));
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > 512) return empty(413);

  // The production frontend has no public port. Nginx rebuilds this header
  // from its trusted real-IP configuration. Never use a forwarding chain.
  const ip = headers.get("x-real-ip");
  const agent = headers.get("user-agent");
  if (!agent || agent.length > 512 || !ip || !isIP(ip) || ip.includes("%")) return empty(400);

  let event;
  try {
    const body = await request.text();
    if (Buffer.byteLength(body) !== bytes) return empty(400);
    event = validateEvent(JSON.parse(body));
  } catch {
    return empty(400);
  }
  if (!event) return empty(400);

  const site = { site_id: "cecef3a04d4d", hostname: "suomiwow.vaarattu.tv" };
  const upstream = new Headers({ "Content-Type": "application/json", "User-Agent": agent, "X-Real-IP": ip });
  try {
    const response = await fetch("https://analytics.koodattu.dev/api/track", {
      method: "POST", headers: upstream, body: JSON.stringify({ ...site, ...event }),
      redirect: "error", cache: "no-store", credentials: "omit",
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(2400)]),
    });
    await response.body?.cancel();
    return empty(response.ok ? 204 : 502);
  } catch {
    return empty(502);
  }
}
