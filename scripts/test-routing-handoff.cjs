
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {stripTypeScriptTypes}=require("node:module");
const read=f=>readFileSync(f,"utf8");
const source=["src/lib/estimates/production.ts","src/lib/maker/work.ts","src/lib/maker/load.ts"]
 .map(f=>read(f).replace(/^import .*$/gm,"").replace(/^export /gm,"")).join("\n");
const {change,earned,loadJobs,progress,cleanPlan,waiting}=new Function("createHash",
 stripTypeScriptTypes(source,{mode:"transform"})+";return {change,earned,loadJobs,progress,cleanPlan,waiting}")(require("node:crypto").createHash);
async function verify(){
 const state=[];
 const award={project:"p",id:"e",revision:"2",reference:"EST-00007",title:"Table",production:{parts:[{id:"top",name:"Walnut Top",after:[]}],owners:["top","top","top"]},lines:[
 {category:"material",description:"Walnut",quantity:25,unit:"board ft"},
 {category:"labor",shopProcess:"Milling",quantity:7.5,unit:"hr"},
 {category:"labor",shopProcess:"Finishing",quantity:5,unit:"hr"}]};
 const db={query:async sql=>({rows:sql.includes("FROM public.projects")?[{id:"p",baseline:"50"}]:sql.includes("FROM public.estimate_awards")?[award]:state})};
 const load=async engineering=>(await loadJobs(db,"w",["p"],engineering))[0];
 const part=(await load(true)).parts[0];
 assert.equal(part.plan.hours,12.5);
 assert.deepEqual(part.plan.steps.map(s=>s.name),["Verify materials","Pull materials","Mill","Coat","Final QC"]);
 assert.throws(()=>change([part],part,"complete"),/Confirm/);
 const approved=change([part],part,"plan",{...part.plan,steps:[...part.plan.steps,{cell:2,name:"Glue-up"}]});
 state.push({...approved,project:"p",revision:1});
 const maker=await load(false);
 assert.equal(maker.overall,50);
 assert.deepEqual(maker.parts[0].plan,approved.plan);
 assert.equal(change(maker.parts,maker.parts[0],"complete").completed,1);
 assert.equal((await load(true)).parts[0].revision,1);
 console.log("PASS: Walnut route, hours, custom work and Maker handoff (simulated data).");
}
verify().catch(e=>{console.error(e);process.exitCode=1});

// OPOSSUM Engineering handoff v2
