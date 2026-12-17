import Link from "next/link";
import {Suspense} from "react";
import {requireCurrentWorkspace} from "@/lib/authorization/currentWorkspace";
import {db} from "@/lib/db";
async function History(){
 const access=await requireCurrentWorkspace();
 if(!["owner","admin"].includes(access.role))return <Link href="/knowledge">Back to Knowledge · Owner or admin access required</Link>;
 const {rows}=await db.query<{id:string;closed:string;name:string;ref:string;profit:string;notes:string}>(`SELECT project_id AS id,closed_at::date::text AS closed,snapshot->>'name' AS name,snapshot->>'ref' AS ref,snapshot#>>'{summary,profit}' AS profit,snapshot#>>'{actual,notes}' AS notes FROM public.knowledge_production_closeouts WHERE workspace_id=$1 ORDER BY closed_at DESC`,[access.workspaceId]);
 return <main className="mx-auto max-w-5xl space-y-4 bg-[#071525] p-6 text-[#EAF4FF]">
  <nav className="flex gap-4 text-[#A5D4FF] underline"><Link href="/knowledge">Back to Knowledge</Link><Link href="/maker">Maker</Link></nav>
  <h1 className="text-3xl font-bold">Production closeout history</h1>
  {!rows.length&&<p>No completed production closeouts yet.</p>}
  {rows.map(r=><article key={r.id} className="rounded-xl border border-[#315471] bg-[#12283E] p-4">
   <Link className="font-semibold text-[#A5D4FF] underline" href={"/maker/production-closeout?projectId="+r.id}>{r.ref} · {r.name}</Link>
   <p>{r.closed} · Job profit {Number(r.profit).toLocaleString("en-US",{style:"currency",currency:"USD"})}</p>
   <p className="whitespace-pre-wrap">{r.notes}</p>
  </article>)}
 </main>
}
export default function Page(){return <Suspense fallback={<p>Loading history…</p>}><History/></Suspense>}

// OPOSSUM production closeout 066

// OPOSSUM closeout contrast v1
