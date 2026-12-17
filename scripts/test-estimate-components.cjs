const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {stripTypeScriptTypes:strip}=require("node:module");
const read=file=>readFileSync(file,"utf8");
const logic=read("src/lib/estimates/production.ts");
const route=read("src/app/api/estimates/route.ts");
const section=(from,to)=>route.slice(route.indexOf(from),route.indexOf(to,route.indexOf(from)));
const {parsePlan,productionRows,calculateTotals,captureRevision}=new Function(strip(
  logic.replaceAll("export ","")+section("function parseDecimal","function normalizedLines")+
  section("function calculateTotals","async function authenticate")+section("async function captureRevision","export async function GET"),
  {mode:"transform"})+";return {parsePlan,productionRows,calculateTotals,captureRevision}")();
async function verify(){
 const labor=quantity=>({quantity,category:"labor",unit:"hr",extendedCost:(quantity*45).toFixed(2)});
 const lines=[{category:"material",unit:"bf",quantity:40,extendedCost:"400.00"},
  {category:"labor",unit:"group",quantity:1,group:{parts:[labor(12),labor(8)]},extendedCost:"900.00"},labor(12),labor(4),labor(4)];
 const parts=["Top","Base","Rails","Assembly"].map((name,i)=>({name,id:"p"+i,after:i===3?["p0","p1","p2"]:[]}));
 const plan=parsePlan({parts,owners:["p0","p0","p1","p2","p3"]},lines.length,true);
 const total=()=>calculateTotals(lines,"12","25").totals.estimatedPrice;
 assert.equal(total(),"3080.00");
 const saved=[];
 const fake={query:async(sql,args)=>{assert.match(sql,/production/);saved.push(JSON.parse(args[3]));return {rowCount:1}}};
 await captureRevision(fake,"workspace","estimate",plan);
 plan.owners[2]="p0";plan.parts[0].name="Changed";
 await captureRevision(fake,"workspace","estimate",plan);
 assert.deepEqual(productionRows(saved[0],lines).map(p=>p.share),[50,30,10,10]);
 assert.equal(saved[0].parts[0].name,"Top");
 assert.equal(productionRows(saved[1],lines)[0].hours,32);
 assert.equal(productionRows(saved[1],lines)[0].share,null);
 assert.equal(total(),"3080.00");
 assert.equal(parsePlan(undefined,5,true).parts.length,1);
 assert.throws(()=>parsePlan(plan,5,true),/cost line/);
 assert.throws(()=>parsePlan({...plan,owners:["p9"]},1,false),/Assign/);
 plan.parts[0].after=["p3"];
 assert.throws(()=>parsePlan(plan,5,false),/circular/);
 console.log("PASS: Grouped hours, labor shares, reassignment, revision payloads, legacy default, dependencies and unchanged totals.");
}
verify().catch(e=>{console.error(e);process.exitCode=1});
