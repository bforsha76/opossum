const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {stripTypeScriptTypes}=require("node:module");
const read=f=>readFileSync(f,"utf8");
const source=["src/lib/estimates/production.ts","src/lib/maker/work.ts","src/lib/maker/load.ts"]
 .map(f=>read(f).replace(/^import .*$/gm,"").replace(/^export /gm,"")).join("\n");
const {change,earned,loadJobs,progress,cleanPlan,waiting}=new Function("createHash",
 stripTypeScriptTypes(source,{mode:"transform"})+";return {change,earned,loadJobs,progress,cleanPlan,waiting}")(require("node:crypto").createHash);
async function test(){
 const parts=["Top","Base","Rails","Assembly"].map((name,i)=>({name,id:"p"+i,after:i===3?["p0","p1","p2"]:[]}));
 const lines=[20,12,4,4].map(quantity=>({quantity,unit:"hr",category:"labor"}));
 const award={project:"project",id:"estimate",title:"Table",reference:"EST-01",revision:"1",lines,production:{parts,owners:parts.map(p=>p.id)}};
 const state=[];
 const db={query:async sql=>({rows:sql.includes("FROM public.projects")?[{id:"project",baseline:"50"}]:sql.includes("FROM public.estimate_awards")?[award]:state})};
 const load=async()=> (await loadJobs(db,"w",["project"]))[0];
 const initial=await load();assert.equal(initial.overall,50);
 const work=initial.parts;
 assert.throws(()=>change(work,work[0],"complete"),/Confirm/);
 function act(index,action,plan){
  const updated=change(work,work[index],action,plan);
  updated.revision++;work[index]=updated;
  state[index]={...updated,project:"project"};
 }
 for(let i=0;i<4;i++)act(i,"plan",{hours:999,steps:[{name:"Cut",cell:1},{name:"Build",cell:2}]});
 assert.equal(work[1].plan.hours,12);
 assert.throws(()=>act(3,"complete"),/required/);
 act(1,"complete");assert.equal(earned(work[1]),0.6);
 act(1,"complete");assert.equal(progress(work),30);
 const next=await load();assert.equal(next.overall,65);assert.notEqual(initial.token,next.token);
 assert.throws(()=>act(1,"complete"),/Refresh/);
 for(const i of [2,0]){act(i,"complete");act(i,"complete");}
 assert.equal(waiting(work,work[3]).length,0);
 act(3,"complete");assert.throws(()=>act(0,"undo"),/dependent/);
 act(3,"complete");assert.equal((await load()).overall,100);
 act(3,"undo");assert.equal((await load()).overall,98);
 assert.throws(()=>cleanPlan({steps:[],hours:1},null));
 assert.equal(progress([{...work[0],plan:{...work[0].plan,hours:0}}]),null);
 state.length=0;award.production=undefined;
 const legacy=await load();assert.equal(legacy.parts.length,1);assert.equal(legacy.parts[0].quoted,40);
 console.log("PASS: Parallel parts, fixed labor shares, omitted cells, dependencies, undo, progress 50/65/100/98 and legacy awards.");
}
test().catch(e=>{console.error(e);process.exitCode=1});
