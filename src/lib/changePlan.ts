export type Stock={id:string;sku:string;name:string;unit:string;unitId:string};
export type Package={estimate:string;key:string;component:string;items:(Stock&{qty:string})[];steps:{cell:number;name:string}[]};
export type Options={stock:Stock[];parts:{key:string;name:string}[]};
export function routeAfterChange(existing:Package["steps"],completed:number,pack:Package,num:number){
 const past=existing.slice(0,completed),future=existing.slice(completed);
 const next=pack.steps.map(s=>({cell:s.cell,name:"CO-"+num+" · "+s.name}));
 if(pack.items.length&&!future.some(s=>s.name==="Pull materials")){
  if(!future.some(s=>s.name==="Verify materials"))next.unshift({cell:0,name:"CO-"+num+" · Verify materials"});
  next.splice(next[0]?.name==="CO-"+num+" · Verify materials"?1:0,0,{cell:0,name:"Pull materials"});
 }
 const result=[...past,...[...future,...next].sort((a,b)=>a.cell-b.cell)];
 if(!result.length||result.length>100)throw Error("Review the 100-operation route limit.");
 return result;
}

// OPOSSUM change automation 070
