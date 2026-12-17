import Link from "next/link";
import { Suspense } from "react";

import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import PriceBook from "./PriceBook";

async function SupplierPrices() {
  const access = await requireCurrentWorkspace();
  return (
    <main className="mx-auto max-w-[1400px] space-y-4 bg-[#071525] px-5 py-6 text-[#E8F2FF]">
      <div className="flex gap-4 text-sm text-[#E6D58A]">
        <Link href="/suppliers" className="hover:underline">Back to Suppliers</Link>
        <Link href="/knowledge/material-prices" className="hover:underline">Knowledge price history</Link>
      </div>
      <h1 className="text-3xl font-semibold">Vendor Price Book</h1>
      <PriceBook key={access.workspaceId} workspaceId={access.workspaceId} canManage={access.role === "owner" || access.role === "admin"} />
    </main>
  );
}
export default function SupplierPriceBookPage() {
  return <Suspense fallback={<p role="status" className="p-5">Loading price book…</p>}><SupplierPrices /></Suspense>;
}
