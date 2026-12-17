import type {Package} from "./changePlan";
export type Change={plan?:Package|null;applied?:{orders:string[];activity:string[];added:number}|null;num:number;seq:number;state:string;scope:string;materials:string;labor:string;hours:string;other_cost:string;markup:string;price:string;note:string;recorded_at:string};
export const fields=["materials","labor","hours","other_cost","markup"] as const;
export type Draft=Pick<Change,typeof fields[number]|"scope"|"plan">;
export function quote(d:Draft){
 if(typeof d?.scope!=="string"||!d.scope.trim()||d.scope.length>1500)throw Error("Describe the scope change.");
 const [m,l,,o,p]=fields.map(k=>{
  const s=d[k];
  if(typeof s!=="string"||!(/^-?\d{1,8}(\.\d{1,2})?$/).test(s))throw Error("Use up to two decimals in every field.");
  return BigInt(Math.round(Number(s)*100));
 });
 if(p<0||p>100000)throw Error("Markup must be between 0 and 1000%.");
 const cost=m+l+o;
 const raw=cost*(BigInt(10000)+p);
 return {cost:Number(cost)/100,price:Number((raw+(raw<0?-BigInt(5000):BigInt(5000)))/BigInt(10000))/100};
}
export function transition(state:string,action:string){
 const allowed:Record<string,string[]>={draft:["draft","submitted","cancelled"],submitted:["approved","declined","cancelled"],approved:[]};
 return allowed[state]?.includes(action)===true;
}

// OPOSSUM customer change orders 068

// OPOSSUM change handoff 069

// OPOSSUM change automation 070
