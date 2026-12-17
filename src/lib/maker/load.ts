import "server-only";
import type { PoolClient } from "pg";
import { createHash } from "node:crypto";
import { parsePlan,productionRows } from "@/lib/estimates/production";
import { defaultSteps, progress, type Part,type Job,type Plan } from "./work";

type SourceLine=Parameters<typeof productionRows>[1][number] & {description:string};
type Award={project:string;id:string;revision:string;reference:string;title:string;production:unknown;lines:SourceLine[]};
type State={project:string;key:string;plan:Plan;revision:number;completed:number};

function suggestRoute(lines:SourceLine[],name:string,hasNext:boolean){
  const steps:Plan["steps"]=[];
  const add=(cell:number,name:string)=>steps.push({cell,name});
  if(lines.some(l=>l.category==="material")){
    add(0,"Verify materials");
    add(0,"Pull materials");
  }
  const labels=lines.flatMap(l=>l.group?.parts??[l]).filter(l=>l.category==="labor").map(l=>{
    const item=l as {shopProcess?:string;description?:string};
    return [item.shopProcess,item.description].filter(Boolean).join(" ");
  });
  const text=labels.join(" ").replace(/[_-]/g," ");
  const rules:[number,string,RegExp][]=[
    [0,"Review cut list",/\bcut list\b/i],
    [1,"Mill",/\b(mill(ing)?|planing|jointing)\b/i],
    [1,"Cut",/\b(cutting|sawing|cut(?! list))\b/i],
    [1,"CNC",/\bcnc\b/i],[1,"Drill",/\bdrill(ing)?\b/i],
    [1,"Edgeband",/\bedge ?band(ing)?\b/i],
    [2,"Subassembly",/\bsub ?assembly\b/i],[2,"Joinery",/\bjoinery\b/i],
    [2,"Weld",/\bweld(ing)?\b/i],[2,"Assemble",/\b(assembly|assemble|assembling)\b/i],
    [2,"Fit hardware",/\b(fit|install) hardware\b/i],
    [3,"Sand",/\bsand(ing)?\b/i],[3,"Stain",/\bstain(ing)?\b/i],
    [3,"Coat",/\b(coat(ing)?|finishing|spraying|painting)\b/i],[3,"Cure",/\bcur(e|ing)\b/i],
    [4,"Stage",/\bstaging\b/i],[4,"Pack",/\bpack(ing)?\b/i],
    [4,"Deliver",/\bdeliver(y)?\b/i],[4,"Install",/\b(installation|install(?! hardware))\b/i]
  ];
  const basis=text.replace(/sub assembly/gi,"subassembly")+(/\bfinal assembly\b/i.test(name)?" assembly":"");
  for(const [cell,title,re] of rules)if(cell<4&&re.test(basis))add(cell,title);
  if(hasNext)add(4,"Internal handoff");
  else {
    add(4,"Final QC");
    for(const [cell,title,re] of rules)if(cell===4&&re.test(basis))add(cell,title);
  }
  return steps;
}

function explode(a:Award):Part[]{
  const plan=parsePlan(a.production??undefined,a.lines.length,false);
  const key=(id:string)=>[a.id,a.revision,id].join(":");
  return productionRows(plan,a.lines).map(row=>{
    const assigned=a.lines.filter((_,i)=>plan.owners[i]===row.id);
    const labor=assigned.flatMap(l=>l.group?.parts??[l]).filter(l=>l.category==="labor");
    const quoted=row.hours>0&&labor.every(l=>/^(hr|hrs|hour|hours|h)$/i.test(l.unit.trim()))?row.hours:null;
    return {
      key:key(row.id),name:row.name==="Complete job"?a.title:row.name,
      source:a.reference+" · Rev "+a.revision,after:row.after.map(key),quoted,
      materialSources:a.lines.flatMap((line,i)=>plan.owners[i]===row.id&&line.category==="material"?[key(String(i+1))]:[]),
      materials:assigned.filter(l=>l.category==="material").map(l=>l.description+" · "+Number(l.quantity)+" "+l.unit),
      plan:{hours:quoted??0,steps:suggestRoute(assigned,row.name,plan.parts.some(p=>p.after.includes(row.id)))},revision:0,completed:0
    };
  });
}
export async function loadJobs(c:PoolClient,w:string,ids:string[],engineering=false,changePlanning=false):Promise<Job[]>{
  if(!ids.length)return [];
  const jobs=(await c.query<{id:string;ref:string;name:string;baseline:string}>(`
    SELECT p.record_id id,p.reference_number ref,p.name,
     coalesce((SELECT sum(m.board_weight*m.board_percent/100) FROM public.project_milestones m
       WHERE m.workspace_id=p.workspace_id AND m.project_record_id=p.record_id AND m.board_lane IN ('planning','design','execution')),0)::text baseline
    FROM public.projects p JOIN public.opossum_records r ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
    WHERE p.workspace_id=$1 AND p.record_id=ANY($2::uuid[]) AND ${changePlanning?"TRUE":engineering?"p.board_release IS NULL AND p.workflow_stage='design'":"p.board_release IS NOT NULL"}
    AND r.lifecycle_status='active' AND p.status NOT IN ('completed','cancelled') ORDER BY p.reference_number`,[w,ids])).rows;
  const awards=(await c.query<Award>(`SELECT a.project_id project,a.estimate_id id,a.revision::text,
    h.snapshot->>'reference_number' reference,h.snapshot->>'title' title,h.snapshot->'production' production,h.snapshot->'lines' lines
    FROM public.estimate_awards a JOIN public.award_work_revisions h ON
    (h.workspace_id,h.estimate_record_id,h.revision)=(a.workspace_id,a.estimate_id,a.revision)
    WHERE a.workspace_id=$1 AND a.project_id=ANY($2::uuid[]) ORDER BY a.recorded_at,a.estimate_id`,[w,ids])).rows;
  const saved=(await c.query<State>(`SELECT project_id project,component_key AS key,revision,plan,completed
    FROM public.maker_component_work WHERE workspace_id=$1 AND project_id=ANY($2::uuid[])`,[w,ids])).rows;
  const loaded=jobs.map(j=>{
    const parts=awards.filter(a=>a.project===j.id).flatMap(explode);
    if(engineering&&!parts.length)return null;
    if(!parts.length)parts.push({key:"job",name:j.name,source:"Project",quoted:null,after:[],materials:[],
      plan:{hours:0,steps:defaultSteps()},completed:0,revision:0});
    for(const part of parts){
      const state=saved.find(s=>s.project===j.id&&s.key===part.key);
      if(state){part.plan=state.plan;part.revision=state.revision;part.completed=state.completed;}
    }
    const percent=progress(parts);
    const token=createHash("sha256").update(JSON.stringify(parts.map(p=>[p.key,p.revision,p.materialSources]))).digest("hex");
    return {id:j.id,ref:j.ref,name:j.name,parts,percent,overall:Number((Number(j.baseline)+(percent??0)/2).toFixed(2)),token};
  });
  return loaded.filter((j):j is NonNullable<typeof j>=>j!==null);
}

// Maker inventory check v1

// Engineering routing v1

// OPOSSUM Engineering handoff v2

// OPOSSUM post-award materials 065

// OPOSSUM change automation 070
