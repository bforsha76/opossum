import { Suspense } from "react";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import RegisterInventoryItem from "./RegisterInventoryItem";

type Props = { searchParams: Promise<{ projectId?: string; unit?: string }> };

async function LiveInventory({ searchParams }: Props) {
  const access = await requireCurrentWorkspace();
  const { projectId, unit } = await searchParams;
  const returnTo = projectId && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(projectId)
    ? `/projects/${projectId}` : "/inventory";
  return <RegisterInventoryItem workspaceId={access.workspaceId} returnTo={returnTo}
    canRegister={access.role === "owner" || access.role === "admin"} canInitialize={access.role === "owner"}
    preferredUnit={typeof unit === "string" ? unit.slice(0, 100) : ""} />;
}

export default function Page(props: Props) {
  return <Suspense fallback={<p className="p-6">Loading live inventory…</p>}><LiveInventory {...props} /></Suspense>;
}
