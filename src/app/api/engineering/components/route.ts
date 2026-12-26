import { NextRequest, NextResponse } from "next/server";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import { TransactionAccessError } from "@/lib/authorization/transactionAccess";
import { hasConfiguredRequestOrigin } from "@/lib/localRequestOrigin";
import { ComponentError, readComponentRegister } from "@/lib/engineering/componentRegister";
import { COMPONENT_HTTP_MAX_BYTES } from "@/lib/engineering/componentCommand";
import { appendComponentCommand } from "@/lib/engineering/componentWrite";

const headers = { "Cache-Control": "private, no-store" };
const errors: Partial<Record<number, string>> = {
  400: "Invalid component request or technical metadata.",
  401: "Authentication required.",
  403: "Component access is not authorized.",
  404: "Project or component unavailable.",
  409: "Component or project changed. Refresh before retrying.",
  413: "Component request exceeds the allowed size.",
  415: "Send application/json with UTF-8 encoding.",
  503: "Component register is unavailable on this database.",
};

function json(body: object, status = 200) {
  return NextResponse.json(body, { status, headers });
}

function reject(status: number) {
  return json({ error: errors[status] ?? "Unable to access engineering components." }, status);
}

function fail(error: unknown, serviceStarted: boolean) {
  if (error instanceof ComponentError || error instanceof TransactionAccessError) {
    if ([400, 401, 403, 404, 409, 413, 415].includes(error.status))
      return reject(error.status);
  }
  const code = (error as { code?: string } | null)?.code;
  if (serviceStarted) {
    if (["23505", "40001", "55000", "40P01", "55P03"].includes(code ?? ""))
      return reject(409);
    if (code === "42501") return reject(403);
    if (["23514", "22P02", "22001", "22003"].includes(code ?? ""))
      return reject(400);
    if (code === "42P01") return reject(503);
  }
  // No SQL messages, request metadata, session tokens or stack traces in logs or responses.
  console.error("Engineering component request failed.");
  return reject(500);
}

async function authenticatedSession() {
  const token = await getSessionCookie();
  return token ? await validateSession(token) : null;
}

async function readBody(request: NextRequest): Promise<unknown> {
  const media = request.headers.get("content-type")?.split(";").map(v => v.trim().toLowerCase());
  if (!media || media[0] !== "application/json" ||
      media.slice(1).some(v => !/^charset\s*=\s*(?:utf-8|"utf-8")$/.test(v)) ||
      media.length > 2)
    throw new ComponentError("Unsupported media type.", 415);
  const encoding = request.headers.get("content-encoding");
  if (encoding !== null && encoding.trim().toLowerCase() !== "identity")
    throw new ComponentError("Unsupported encoding.", 415);
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    if (!/^\d+$/.test(declared)) throw new ComponentError("Invalid content length.");
    if (Number(declared) > COMPONENT_HTTP_MAX_BYTES)
      throw new ComponentError("Request too large.", 413);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new ComponentError("Missing request body.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > COMPONENT_HTTP_MAX_BYTES)
        throw new ComponentError("Request too large.", 413);
      body += decoder.decode(part.value, { stream: true });
    }
    if (declared !== null && size !== Number(declared))
      throw new ComponentError("Content length mismatch.");
    body += decoder.decode();
    return JSON.parse(body);
  } catch (error) {
    // Do not keep consuming an invalid or oversized body, or await a tee's cancellation.
    void reader.cancel().catch(() => {});
    if (error instanceof ComponentError) throw error;
    throw new ComponentError("Invalid JSON request.");
  } finally {
    reader.releaseLock();
  }
}

export async function GET(request: NextRequest) {
  let serviceStarted = false;
  try {
    const session = await authenticatedSession();
    if (!session) return reject(401);
    // The service validates parameter names, duplicates, UUIDs and bounded cursors.
    if (Buffer.byteLength(request.nextUrl.search, "utf8") > 4096)
      return reject(400);
    serviceStarted = true;
    return json(await readComponentRegister(request.nextUrl.searchParams, session.user.id, session.id));
  } catch (error) {
    return fail(error, serviceStarted);
  }
}

export async function POST(request: NextRequest) {
  let serviceStarted = false;
  try {
    if (!hasConfiguredRequestOrigin(request.headers.get("origin")))
      return reject(403);
    const session = await authenticatedSession();
    if (!session) return reject(401);
    if (request.nextUrl.search) return reject(400);
    const command = await readBody(request);
    // The service validates the command, owns the transaction, locks the project,
    // rechecks authorization, and returns only after commit. Never retry here.
    serviceStarted = true;
    const result = await appendComponentCommand(command, session.user.id, session.id);
    return json(result, result.replayed ? 200 : 201);
  } catch (error) {
    return fail(error, serviceStarted);
  }
}
