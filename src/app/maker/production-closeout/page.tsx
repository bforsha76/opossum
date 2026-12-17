import Link from "next/link";
import {Suspense} from "react";
import {requireCurrentWorkspace} from "@/lib/authorization/currentWorkspace";
import {idPattern} from "@/lib/projects/materialRequirements";
import ReviewPanel from "./ReviewPanel";
type Props={searchParams:Promise<{projectId?:string}>};
async function Content({searchParams}:Props){
 const access=await requireCurrentWorkspace();
 const {projectId}=await searchParams;
 if(!["owner","admin"].includes(access.role)||typeof projectId!=="string"||!idPattern.test(projectId))return <Link href="/maker">Select a project in Maker as an owner or admin.</Link>;
 return <main className="mx-auto max-w-6xl space-y-4 bg-[#071525] p-6 text-[#EAF4FF]">
  <nav className="flex gap-5 text-[#A5D4FF] underline"><Link href="/maker">Back to Maker</Link><Link href="/knowledge/production-closeouts">Closeout history</Link></nav>
  <h1 className="text-3xl font-bold text-[#EA8C81]">Production closeout</h1>
  <ReviewPanel key={projectId} projectId={projectId.toLowerCase()} workspaceId={access.workspaceId}/>
 </main>;
}
export default function Page(props:Props){return <Suspense fallback={<p>Loading…</p>}><Content {...props}/></Suspense>}

// OPOSSUM production closeout 066

// OPOSSUM closeout contrast v1
