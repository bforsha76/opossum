import { Suspense } from "react";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import { validId } from "@/lib/market/model";
import MarketClient from "./MarketClient";

type Props={searchParams:Promise<{opportunity?:string|string[];customer?:string|string[];tab?:string|string[]}>};
async function ProtectedMarket({searchParams}:Props){
 const access=await requireCurrentWorkspace(),params=await searchParams;
 return <MarketClient key={access.workspaceId+":"+access.userId+":"+access.role} workspaceId={access.workspaceId} role={access.role}
 initialOpportunity={validId(params.opportunity)?params.opportunity.toLowerCase():null}
 initialCustomer={validId(params.customer)?params.customer.toLowerCase():null} initialTab={typeof params.tab==="string"?params.tab:null}/>;
}
export default function MarketPage(props:Props){
 return <Suspense fallback={<main className="min-h-screen bg-[#071525] p-8 text-[#E8F2FF]">Loading Market…</main>}><ProtectedMarket {...props}/></Suspense>;
}
