"use client";
import type {Package,Options} from "@/lib/changePlan";
const stations=["Prep","Mill","Build","Finish","Deliver"];
const field="min-w-0 w-full rounded-lg border border-[#47647c] bg-[#081729] p-2 text-white";
export function WorkSummary({plan}:{plan?:Package|null}){
 if(!plan)return null;
 return <div className="space-y-1 rounded-lg bg-[#122b44] p-3 text-sm">
 <strong>{plan.component}</strong>
 {plan.items.map(i=><p key={i.id}>+{i.qty} {i.unit} · {i.name} · {i.sku}</p>)}
 {plan.steps.map((s,i)=><p key={i}>{stations[s.cell]} · {s.name}</p>)}
 </div>
}
export function WorkEditor({options,plan,estimate,change}:{options:Options;plan?:Package|null;estimate:string;change:(v:Package|null)=>void}){
 const data=plan??{key:"",component:"",estimate,items:[],steps:[]};
 const {items,steps}=data;
 if(plan&&plan.estimate!==estimate)return <p>Open the originating estimate to edit this work plan.</p>;
 return <div className="space-y-3 rounded-xl border border-[#3b6074] bg-[#10263e] p-4">
 <strong>Purchasing and Maker</strong>
 <p className="text-sm text-sky-200">Add quantities and operations for one component. Enter the customer pricing above separately. Approval reserves available stock and drafts shortages. Use a separate order for another component.</p>
 <select aria-label="Affected component" className={field} value={data.key} onChange={e=>change({...data,key:e.target.value,component:options.parts.find(p=>p.key===e.target.value)?.name??""})}>
 <option value="">Choose a component for added work</option>
 {options.parts.map(p=><option key={p.key} value={p.key}>{p.name}</option>)}</select>
 {data.key&&<>
 {items.map((m,i)=><div key={m.id} className="flex flex-wrap items-center gap-2">
 <label className="flex-1">{m.name} · {m.sku} · additional {m.unit}<input className={field} inputMode="decimal" value={m.qty} onChange={e=>change({...data,items:items.map((x,k)=>k===i?{...x,qty:e.target.value}:x)})}/></label>
 <button type="button" onClick={()=>change({...data,items:items.filter((_,k)=>k!==i)})}>Remove</button></div>)}
 <select aria-label="Add inventory item" className={field} value="" onChange={e=>{const m=options.stock.find(x=>x.id===e.target.value);if(m)change({...data,items:[...items,{...m,qty:"1"}]})}}>
 <option value="">+ Add inventory material</option>
 {options.stock.filter(x=>!items.some(m=>x.id===m.id)).map(x=><option key={x.id} value={x.id}>{x.name} · {x.sku} · {x.unit}</option>)}</select>
 {steps.map((s,i)=><div className="flex gap-2" key={i}>
 <select className={field+" max-w-36"} aria-label="Station" value={s.cell} onChange={e=>change({...data,steps:steps.map((x,k)=>i===k?{...x,cell:Number(e.target.value)}:x)})}>{stations.map((x,k)=><option key={x} value={k}>{x}</option>)}</select>
 <input aria-label="Operation" className={field} placeholder="Operation, e.g. Cut apron" value={s.name} maxLength={75} onChange={e=>change({...data,steps:steps.map((x,k)=>i===k?{...x,name:e.target.value}:x)})}/>
 <button type="button" onClick={()=>change({...data,steps:steps.filter((_,k)=>k!==i)})}>Remove</button>
 </div>)}
 <button type="button" className="text-emerald-200 underline" onClick={()=>change({...data,steps:[...steps,{cell:1,name:""}]})}>+ Add station operation</button>
 </>}
 </div>
}

// OPOSSUM change automation 070
