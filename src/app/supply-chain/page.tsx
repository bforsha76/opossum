import Link from "next/link";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import { getModuleDefinition } from "@/lib/config/modules";
import { ModuleHeader, ModulePage } from "@/components/ui/OpossumUI";
import ModuleIcon from "@/components/ui/ModuleIcon";

type Counts = { inventory: string; suppliers: string; draft: string; awaiting: string };
const linkStyle = "inline-flex rounded-lg border border-[#426584] px-4 py-2.5 text-sm font-semibold text-[#E8F2FF] transition hover:bg-[#234564] focus-visible:outline-2";

async function SupplyChainWorkspace() {
  const access = await requireCurrentWorkspace();
  // Summaries of existing records; no new purchasing or inventory writes.
  // All current workspace roles have read access to these operational areas.
  const result = await db.query<Counts>(`
    SELECT
      (SELECT count(*)::text FROM public.inventory_items i
       JOIN public.opossum_records r ON (r.workspace_id,r.id)=(i.workspace_id,i.record_id)
       WHERE i.workspace_id=wm.workspace_id AND r.lifecycle_status='active') AS inventory,
      (SELECT count(*)::text FROM public.procurement_suppliers s
       WHERE s.workspace_id=wm.workspace_id) AS suppliers,
      (SELECT count(*)::text FROM public.purchase_orders p
       WHERE p.workspace_id=wm.workspace_id AND p.status='draft') AS draft,
      (SELECT count(*)::text FROM public.purchase_orders p
       WHERE p.workspace_id=wm.workspace_id AND p.status='ordered') AS awaiting
    FROM public.workspace_members wm
    JOIN public.users u ON u.id=wm.user_id
    JOIN public.workspaces w ON w.id=wm.workspace_id
    WHERE wm.workspace_id=$1 AND wm.user_id=$2
      AND wm.status='active' AND u.status='active' AND w.status='active'
  `, [access.workspaceId, access.userId]);
  const counts = result.rows[0];
  if (!counts) redirect("/no-workspace");

  return (
    <ModulePage>
      <ModuleHeader module={getModuleDefinition("supply-chain")} />
      <section aria-label="Supply Chain summary" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Active inventory items", value: counts.inventory, href: "/inventory" },
          { label: "Suppliers", value: counts.suppliers, href: "/suppliers" },
          { label: "Draft purchase orders", value: counts.draft, href: "/suppliers" },
          { label: "Ordered, not fully received", value: counts.awaiting, href: "/suppliers" },
        ].map(metric => (
          <Link key={metric.label} href={metric.href} className="rounded-xl border border-[#34516D] bg-[#102942] p-4 transition hover:border-[#F2B86B] focus-visible:outline-2">
            <p className="text-sm text-[#B9D1E6]">{metric.label}</p>
            <p className="mt-2 text-3xl font-semibold tabular-nums text-[#F2B86B]">{metric.value}</p>
          </Link>
        ))}
      </section>
      <section aria-label="Supply Chain workspaces" className="grid gap-4 lg:grid-cols-2">
        <article className="flex flex-col gap-4 rounded-xl border border-[#34516D] bg-[#0C2036] p-6">
          <div className="flex items-center gap-3">
            <span className="rounded-lg border border-[#F2B86B]/40 bg-[#F2B86B]/10 p-3 text-[#F2B86B]"><ModuleIcon moduleKey="inventory" size={32} /></span>
            <div><h2 className="text-xl font-semibold">Inventory</h2><p className="text-sm text-[#B9D1E6]">Materials, stock, locations and movements</p></div>
          </div>
          <p className="text-sm leading-6 text-[#C2D8EC]">Review stock and material availability, register materials and manage inventory transactions in the existing workspace.</p>
          <div className="mt-auto flex flex-wrap gap-3"><Link className={linkStyle} href="/inventory">Open Inventory →</Link></div>
        </article>
        <article className="flex flex-col gap-4 rounded-xl border border-[#34516D] bg-[#0C2036] p-6">
          <div className="flex items-center gap-3">
            <span className="rounded-lg border border-[#E6D58A]/40 bg-[#E6D58A]/10 p-3 text-[#E6D58A]"><ModuleIcon moduleKey="suppliers" size={32} /></span>
            <div><h2 className="text-xl font-semibold">Suppliers</h2><p className="text-sm text-[#B9D1E6]">Sourcing, purchase orders and receiving</p></div>
          </div>
          <p className="text-sm leading-6 text-[#C2D8EC]">Manage supplier relationships, review purchase orders and receive materials. Access supplier pricing through the existing price book.</p>
          <div className="mt-auto flex flex-wrap gap-3">
            <Link className={linkStyle} href="/suppliers">Open Suppliers →</Link>
            <Link className={linkStyle} href="/suppliers/price-book">Price Book</Link>
          </div>
        </article>
      </section>
    </ModulePage>
  );
}

export default function SupplyChainPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-[#071525] p-6 text-[#E8F2FF]"><p role="status">Loading Supply Chain…</p></main>}>
      <SupplyChainWorkspace />
    </Suspense>
  );
}
