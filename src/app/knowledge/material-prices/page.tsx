import Link from "next/link";
import { Suspense } from "react";

import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import PriceBook from "@/app/suppliers/price-book/PriceBook";

async function MaterialPrices() {
  const access = await requireCurrentWorkspace();
  return (
    <main className="mx-auto max-w-[1400px] space-y-4 bg-[#071525] px-5 py-6 text-[#E8F2FF]">
      <div className="flex gap-4 text-sm text-[#93C5FD]">
        <Link href="/knowledge" className="hover:underline">Back to Knowledge</Link>
        <Link href="/suppliers/price-book" className="hover:underline">Vendor Price Book</Link>
      </div>
      <h1 className="text-3xl font-semibold">Supplier price history</h1>
      <PriceBook key={access.workspaceId} workspaceId={access.workspaceId} canManage={false} />
    </main>
  );
}
export default function MaterialPriceHistoryPage() {
  return <Suspense fallback={<p role="status" className="p-5">Loading price history…</p>}><MaterialPrices /></Suspense>;
}
