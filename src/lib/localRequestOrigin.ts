import type { NextRequest } from "next/server";

export function hasLocalRequestOrigin(request: NextRequest, origin: string | null): boolean {
  if (origin === request.nextUrl.origin) return true;
  if (!origin || process.env.NODE_ENV !== "development") return false;

  const { protocol, hostname, port } = request.nextUrl;
  if (hostname !== "localhost" && hostname !== "127.0.0.1") return false;
  const alternateHost = hostname === "localhost" ? "127.0.0.1" : "localhost";
  return origin === `${protocol}//${alternateHost}${port ? `:${port}` : ""}`;
}
