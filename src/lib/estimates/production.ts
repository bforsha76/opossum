export type ProductionPart = { id:string; name:string; after:string[] };
export type ProductionPlan = { parts:ProductionPart[]; owners:string[] };
export type ProductionRow = ProductionPart & { hours:number; share:number|null; lineCount:number };
export function singlePart():ProductionPart[] {
  return [{id:"main",name:"Complete job",after:[]}];
}

// Owners follow the immutable line_number order in this revision only.
export function parsePlan(value:unknown,count:number,reviewed:boolean):ProductionPlan {
  if(value===undefined) return {parts:singlePart(),owners:Array(count).fill("main")};
  const plan=value as Partial<ProductionPlan>|null;
  if(!plan || !Array.isArray(plan.parts) || !plan.parts.length || plan.parts.length>100 ||
     !Array.isArray(plan.owners) || plan.owners.length!==count) throw new Error("Check component assignments.");
  const ids=new Set<string>(), names=new Set<string>();
  const parts=plan.parts.map(p=>{
    if(!p || typeof p.id!=="string" || !/^[a-z0-9-]{1,48}$/i.test(p.id) || ids.has(p.id) ||
       typeof p.name!=="string" || !p.name.trim() || p.name.length>100 || /[\u0000-\u001f]/.test(p.name) ||
       !Array.isArray(p.after) || p.after.length>99 || new Set(p.after).size!==p.after.length)
      throw new Error("Give every component a valid name and check its dependencies.");
    const name=p.name.trim();
    if(names.has(name.toLowerCase())) throw new Error("Use a different name for each component.");
    names.add(name.toLowerCase()); ids.add(p.id);
    return {id:p.id,name,after:[...p.after]};
  });
  const owners=plan.owners;
  if(owners.some(id=>!ids.has(id))) throw new Error("Assign each line to a component.");
  const ready=new Set<string>();
  while(ready.size<parts.length){
    const next=parts.find(p=>!ready.has(p.id)&&p.after.every(id=>ready.has(id)));
    if(!next) throw new Error("Check component dependencies for a missing component or a circular link.");
    if(reviewed&&!owners.includes(next.id)) throw new Error("Add a cost line to "+next.name+" or remove it before review.");
    ready.add(next.id);
  }
  return {parts,owners};
}

type Line = { category:string; quantity:string|number; unit:string; group?:{parts:Line[]}|null };
export function productionRows(plan:ProductionPlan,lines:Line[]):ProductionRow[]{
  const hours=plan.parts.map(part=>{
    let units=0,unknown=false;
    lines.forEach((line,i)=>{
      if(plan.owners[i]!==part.id)return;
      for(const row of line.group?.parts??[line]){
        if(row.category!=="labor")continue;
        if(!/^(hr|hrs|hour|hours|h)$/i.test(row.unit?.trim()) || !Number.isFinite(Number(row.quantity))) unknown=true;
        else units+=Math.round(Number(row.quantity)*10000);
      }
    });
    return { ...part,hours:units/10000,unknown,lineCount:plan.owners.filter(id=>id===part.id).length };
  });
  const total=hours.reduce((n,p)=>n+p.hours,0);
  const ready=total>0&&hours.every(p=>!p.unknown&&p.hours>0);
  return hours.map(({unknown,...p})=>({...p,share:ready?Number((100*p.hours/total).toFixed(2)):null}));
}
