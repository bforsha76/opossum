import { Suspense } from "react";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import SuppliersClient from "./SuppliersClient";

type Props = { searchParams: Promise<{ itemId?: string | string[]; quantity?: string | string[] }> };

async function SuppliersWorkspace({ searchParams }: Props) {
  const access = await requireCurrentWorkspace();
  const { itemId, quantity } = await searchParams;
  const seedItem = typeof itemId === "string" ? itemId : "";
  return <SuppliersClient
    key={`${access.workspaceId}:${access.userId}:${access.role}:${seedItem}:${quantity ?? ""}`}
    workspaceId={access.workspaceId}
    canManage={access.role === "owner" || access.role === "admin"}
    seedItem={seedItem}
    seedQuantity={typeof quantity === "string" && /^\d{1,14}(\.\d{1,6})?$/.test(quantity) ? quantity : ""}
  />;
}

export default function SuppliersPage(props: Props) {
  return (
    <Suspense fallback={<p role="status" className="p-6">Loading suppliers…</p>}>
      <SuppliersWorkspace {...props} />
    </Suspense>
  );
}
