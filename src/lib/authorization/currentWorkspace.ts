import "server-only";

import { selectedWorkspaceId } from "./workspaceSelection";
import { redirect } from "next/navigation";
import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";

import {
  getWorkspaceAccess,
  type WorkspaceAccess,
} from "@/lib/authorization/workspaceAccess";

export type CurrentWorkspaceResult =
  | { status: "unauthenticated" }
  | { status: "no-workspace" }
  | {
      status: "authorized";
      access: WorkspaceAccess;
    };

export async function resolveCurrentWorkspace():
  Promise<CurrentWorkspaceResult> {

  const token = await getSessionCookie();

  if (!token) {
    return { status: "unauthenticated" };
  }

  const session = await validateSession(token);

  if (!session) {
    return { status: "unauthenticated" };
  }

  const workspaceId = await selectedWorkspaceId(session.user.id, session.id);

  if (!workspaceId) {
    return { status: "no-workspace" };
  }

  const access = await getWorkspaceAccess(
    session.user.id,
    workspaceId
  );

  if (!access) {
    return { status: "no-workspace" };
  }

  return {
    status: "authorized",
    access,
  };
}

export async function requireCurrentWorkspace():
  Promise<WorkspaceAccess> {

  const result = await resolveCurrentWorkspace();

  if (result.status === "unauthenticated") {
    redirect("/login");
  }

  if (result.status === "no-workspace") {
    redirect("/no-workspace");
  }

  return result.access;
}