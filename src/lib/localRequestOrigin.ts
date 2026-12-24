import type { NextRequest } from "next/server";

export function getConfiguredAppOrigin(): string | null {
  const configuredAppUrl = process.env.APP_URL;
  if (!configuredAppUrl) return null;

  try {
    const url = new URL(configuredAppUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function hasConfiguredRequestOrigin(origin: string | null): boolean {
  if (!origin) return false;
  const configuredOrigin = getConfiguredAppOrigin();
  return configuredOrigin !== null && origin === configuredOrigin;
}

export function hasLocalRequestOrigin(request: NextRequest, origin: string | null): boolean {
  if (!origin) return false;
  if (hasConfiguredRequestOrigin(origin)) return true;
  if (process.env.NODE_ENV !== "development") return false;
  if (origin === request.nextUrl.origin) return true;

  const { protocol, hostname, port } = request.nextUrl;
  if (hostname !== "localhost" && hostname !== "127.0.0.1") return false;
  const alternateHost = hostname === "localhost" ? "127.0.0.1" : "localhost";
  return origin === `${protocol}//${alternateHost}${port ? `:${port}` : ""}`;
}
