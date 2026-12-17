"use client";
export type Metric={label:string;count:number};
export function OperationsOverview({maker=false,metrics,selected,choose,summary,stations=[]}:{
 maker?:boolean;metrics:Metric[];selected:string;choose:(key:string)=>void;summary:string;stations?:Metric[]
}){
 const color=maker?"#F08C81":"#E6D58A";
 const max=Math.max(1,...stations.map(s=>s.count));
 return <section aria-label={maker?"Maker dashboard":"Suppliers dashboard"} className="my-5 rounded-2xl border border-[#294B6C] bg-[#0E2136] p-4 sm:p-5">
  <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
   <h2 className="text-xl font-semibold" style={{color}}>{maker?"Maker dashboard":"Suppliers dashboard"}</h2>
   <span className="text-sm text-[#C0D8EF]">{summary}</span>
  </header>
  <div className="grid grid-cols-2 gap-2 lg:grid-cols-5">
   {metrics.map(m=><button key={m.label} type="button" aria-pressed={selected===m.label}
    onClick={()=>choose(m.label)} style={{borderColor:selected===m.label?color:"#30506B"}}
    className="rounded-xl border bg-[#142D46] p-3 text-left hover:bg-[#1B3956] aria-pressed:bg-[#203F5B]">
    <span className="block text-sm text-[#D0E3F5]">{m.label}</span>
    <strong className="mt-1 block text-2xl tabular-nums" style={{color:selected===m.label?color:"#F1F7FF"}}>{m.count}</strong>
   </button>)}
  </div>
  {maker&&<>
   <h3 className="mb-2 mt-4 text-sm font-semibold text-[#D0E3F5]">Current components by station</h3>
   <div className="grid gap-2 sm:grid-cols-5">{stations.map(s=>
    <button key={s.label} type="button" aria-pressed={selected===s.label} onClick={()=>choose(s.label)}
     className="rounded-lg p-2 text-sm text-[#DBEAF8] hover:bg-[#18334C] aria-pressed:bg-[#29465F]">
     <span className="flex justify-between gap-2">{s.label}<b>{s.count}</b></span>
     <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-[#061526]"><span className="block h-full rounded-full" style={{background:color,width:100*s.count/max+"%"}}/></span>
    </button>)}</div>
  </>}
  <p className="mt-3 text-xs text-[#AEC9DF]" aria-live="polite">{maker?"Select a station or project count to filter the floor. Parallel work can appear in several stations.":"Select a count to filter purchase orders. Open includes partial and overdue orders."}</p>
 </section>;
}

// OPOSSUM Operations dashboards v1
