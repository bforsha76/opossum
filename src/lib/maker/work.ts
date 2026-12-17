export const cells = [
  {name:"Prep",weight:5,tasks:["Verify materials","Pull materials","Review cut list","Sort and stage stock"]},
  {name:"Mill",weight:15,tasks:["Mill","Cut","CNC","Drill","Edgeband"]},
  {name:"Build",weight:10,tasks:["Subassembly","Joinery","Weld","Assemble","Fit hardware"]},
  {name:"Finish",weight:10,tasks:["Sand","Stain","Coat","Cure","Inspect finish"]},
  {name:"Deliver",weight:10,tasks:["Final QC","Stage","Pack","Deliver","Install","Internal handoff"]}
];
export type Step={cell:number; name:string};
export type Plan={hours:number; steps:Step[]};
export type Part={
 key:string; name:string; source:string; after:string[]; quoted:number|null;
 materialSources?:string[]; materials:string[]; plan:Plan; revision:number; completed:number;
};
export type Job={id:string;name:string;ref:string;parts:Part[];percent:number|null;overall:number;token:string};
export const defaultSteps=()=>cells.map((_,cell)=>({cell,name:["Verify materials","Cut","Assemble","Sand","Final QC"][cell]}));
export function cleanPlan(data:unknown,quoted:number|null):Plan{
  const p=data as Plan;
  if(!p || !Array.isArray(p.steps)||!p.steps.length||p.steps.length>100) throw Error("Select at least one operation.");
  const hours=quoted??p.hours;
  if(typeof hours!=="number"||!Number.isFinite(hours)||hours<=0||
    (quoted===null&&(hours>1000000||hours<0.0001))) throw Error("Enter positive planned hours.");
  const seen=new Set<string>();
  const steps=p.steps.map(s=>{
    if(!s||!Number.isInteger(s.cell)||!cells[s.cell]||typeof s.name!=="string"||
       !s.name.trim()||s.name.length>100||/[\u0000-\u001f]/.test(s.name)) throw Error("Check the operation name and cell.");
    const name=s.name.trim(),key=s.cell+":"+name.toLowerCase();
    if(seen.has(key))throw Error("Use distinct operations within each cell.");
    seen.add(key);
    return {cell:s.cell,name};
  }).sort((a,b)=>a.cell-b.cell);
  return {steps,hours};
}
export function finished(p:Part){return p.completed===p.plan.steps.length;}
export function waiting(parts:Part[],p:Part){
  return p.after.filter(id=>!parts.some(q=>q.key===id&&finished(q)));
}
export function earned(p:Part){
  const steps=p.plan.steps;
  let total=0,value=0;
  cells.forEach((cell,i)=>{
    const count=steps.filter(s=>s.cell===i).length;
    if(count){
      total+=cell.weight;
      value+=cell.weight*steps.slice(0,p.completed).filter(s=>s.cell===i).length/count;
    }
  });
  return total?value/total:0;
}
export function progress(parts:Part[]){
  if(!parts.length||parts.some(p=>!(p.plan.hours>0)))return null;
  const sum=parts.reduce((n,p)=>n+p.plan.hours,0);
  if(parts.every(finished))return 100;
  return Math.min(99.98,Number((100*parts.reduce((n,p)=>n+p.plan.hours*earned(p),0)/sum).toFixed(4)));
}
export function change(parts:Part[],part:Part,action:unknown,plan?:unknown){
  if(action==="plan"){
    if(part.completed)throw Error("Reopen the completed operations before changing the route.");
    return {...part,plan:cleanPlan(plan,part.quoted)};
  }
  if(action==="undo"){
    if(!part.completed)throw Error("No operation to reopen.");
    if(parts.some(p=>p.after.includes(part.key)&&p.completed>0))throw Error("Reopen dependent work first.");
    return {...part,completed:part.completed-1};
  }
  if(action!=="complete"||finished(part))throw Error("Refresh the board.");
  if(!part.revision)throw Error("Confirm the operations for this component first.");
  if(waiting(parts,part).length)throw Error("Finish the required components first.");
  if(progress(parts)===null)throw Error("Set missing hours for all components before recording progress.");
  return {...part,completed:part.completed+1};
}

// Maker inventory check v1
