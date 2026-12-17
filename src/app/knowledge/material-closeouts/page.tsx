import Link from "next/link";
import { Suspense } from "react";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import { db } from "@/lib/db";

type HistoryRow = {
  id: string;
  projectReference: string;
  projectName: string;
  confirmedAt: string;
  snapshot: { materials: { itemId: string; name: string; unit: string; ordered: string; received: string; scrap: string; used: string }[] };
};

async function History() {
  const access = await requireCurrentWorkspace();
  const { rows } = await db.query<HistoryRow>(
    `SELECT id,project_reference AS "projectReference",project_name AS "projectName",confirmed_at::text AS "confirmedAt",snapshot
       FROM public.knowledge_material_closeouts WHERE workspace_id=$1
       ORDER BY confirmed_at DESC,id DESC LIMIT 50`, [access.workspaceId]
  );
  const display = (value: string) => value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  return (
    <main className="mx-auto max-w-[1200px] space-y-4 bg-[#071525] px-5 py-6 text-[#E8F2FF]">
      <Link className="text-sm text-[#93C5FD] hover:underline" href="/knowledge">Back to Knowledge</Link>
      <h1 className="text-3xl font-semibold">Material closeout history</h1>
      {["owner","admin"].includes(access.role)&&<Link className="text-[#A5D4FF] underline" href="/knowledge/production-closeouts">Production closeout history</Link>}
      {rows.length === 0 && <p>No confirmed material closeouts yet.</p>}
      {rows.map(row => (
        <section key={row.id} className="space-y-2 rounded-xl border border-[#355979] bg-[#10263E] p-4">
          <h2 className="font-semibold">{row.projectReference} · {row.projectName}</h2>
          <time dateTime={new Date(row.confirmedAt).toISOString()} className="block text-xs text-[#A7C4DC]">{row.confirmedAt.slice(0, 10)}</time>
          <ul className="space-y-2 text-sm text-[#C7D7EB]">
            {row.snapshot.materials.map(material => (
              <li key={material.itemId}>{material.name} · {display(material.ordered)} {material.unit} ordered · {display(material.received)} received · {display(material.used)} used · {display(material.scrap)} scrap</li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
export default function MaterialCloseoutHistory() {
  return <Suspense fallback={<p role="status" className="p-5">Loading material history…</p>}><History /></Suspense>;
}

// OPOSSUM production closeout 066
