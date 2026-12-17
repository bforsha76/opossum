import type { ProductionRow } from "@/lib/estimates/production";

export default function ProductionSummary({rows}:{rows:ProductionRow[]}) {
  if(!rows.length)return null;
  return <section className="my-3 rounded-xl border border-[#355979] bg-[#0B2036] p-4 text-sm">
    <h4 className="mb-2 font-semibold text-[#E8F2FF]">Production components</h4>
    {rows.map(row=><div key={row.id} className="border-t border-[#294662] py-2">
      <div className="flex flex-wrap justify-between gap-2">
        <strong className="break-words">{row.name}</strong>
        <span className="text-[#95DECA]">{row.lineCount} {row.lineCount===1?"line":"lines"} · {row.hours} hr{row.share!==null?" · "+row.share+"% of labor":""}</span>
      </div>
      {!!row.after.length&&<p className="text-xs text-[#B2CDE6]">After {row.after.map(id=>rows.find(p=>p.id===id)?.name).join(", ")}</p>}
    </div>)}
    {rows.some(row=>row.share===null)&&<p className="text-xs text-[#B2CDE6]">Labor shares are pending until every component has hourly labor and all labor uses hours.</p>}
  </section>;
}
