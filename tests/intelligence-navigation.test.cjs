"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { stripTypeScriptTypes } = require("node:module");
const root = path.join(__dirname, "..");
const read = p => fs.readFileSync(path.join(root,p),"utf8");
const load = p => import("data:text/javascript;base64,"+Buffer.from(stripTypeScriptTypes(read(p))).toString("base64"));

test("Intelligence is separate from the nine business identities", async () => {
  const m=await load("src/lib/config/modules.ts");
  assert.equal(m.OPOSSUM_MODULES.length,9);
  assert.equal(m.OPOSSUM_MODULES.some(x=>x.key==="intelligence"),false);
  assert.equal(m.INTELLIGENCE_MODULE.href,"/intelligence");
  assert.equal(m.INTELLIGENCE_MODULE.shortcut,"i");
  assert.equal(m.INTELLIGENCE_MODULE.color,"#C1CBD6");
  assert.equal(m.SUPPLY_CHAIN_SECTIONS.length,2);
});
test("business process shortcuts remain 1–9, not database codes", async () => {
  const m=await load("src/lib/config/modules.ts");
  assert.deepEqual(m.CORE_MODULE_ORDER,["market","estimate","supply-chain","projects","engineering","maker","people","finance","knowledge"]);
  assert.deepEqual(m.CORE_MODULE_ORDER.map(k=>m.moduleShortcut(m.getModuleDefinition(k))),[1,2,3,4,5,6,7,8,9]);
  assert.deepEqual(m.OPOSSUM_MODULES.map(x=>x.code),["01","02","03","04","05","06","08","09","10"]);
});
test("route boundary and shared navigation lookup",async()=>{
  const m=await load("src/lib/config/modules.ts");
  for(const p of ["/intelligence","/intelligence/providers","/intelligence/"]) {
    assert.equal(m.isIntelligencePath(p),true);
    assert.equal(m.navigationModuleForPath(p),m.INTELLIGENCE_MODULE);
    assert.equal(m.topLevelModuleForPath(p),undefined);
  }
  for(const p of ["/","/intelligence-other","/intel","/projects"]){
    assert.equal(m.isIntelligencePath(p),false);
  }
  for(const p of ["/inventory","/inventory/register","/suppliers/price-book","/supply-chain"])
    assert.equal(m.navigationModuleForPath(p)?.key,"supply-chain");
  assert.equal(m.navigationModuleForPath("/engineering")?.key,"engineering");
});
test("second-key resolver preserves digits and adds I",async()=>{
  const m=await load("src/lib/config/modules.ts");
  for(let i=0;i<=9;i++){
    assert.equal(m.moduleSequenceAction("Digit"+i,String(i)),String(i));
    assert.equal(m.moduleSequenceAction("Numpad"+i,String(i)),String(i));
  }
  assert.equal(m.moduleSequenceAction("KeyI","i"),"i");
  assert.equal(m.moduleSequenceAction("","I"),"i");
  assert.equal(m.moduleSequenceAction("KeyQ","q"),"");
});
test("ten sections, safe default for invalid and duplicate queries",async()=>{
  const m=await load("src/lib/config/intelligence.ts");
  assert.equal(m.INTELLIGENCE_SECTIONS.length,10);
  assert.equal(new Set(m.INTELLIGENCE_SECTIONS.map(x=>x.id)).size,10);
  for(const s of m.INTELLIGENCE_SECTIONS)assert.equal(m.selectIntelligenceSection(s.id),s);
  for(const v of [undefined,"unknown","<script>",["providers","audit"]])assert.equal(m.selectIntelligenceSection(v).id,"command");
});
test("route source uses existing server authorization before rendering section",()=>{
  const s=read("src/app/intelligence/page.tsx");
  assert.match(s,/import \{ requireCurrentWorkspace \} from "@\/lib\/authorization\/currentWorkspace"/);
  assert.match(s,/const access = await requireCurrentWorkspace\(\);[\s\S]*const selected = selectIntelligenceSection/);
  assert.doesNotMatch(s,/\bfetch\s*\(|\bdb\.query|["']use client["']/);
  assert.match(s,/selected.status === "Integrated" \? \([\s\S]*<AICommandCenter\b/);
});
test("shortcut shell retains 0, active path, existing guard and dirty-form confirmation",()=>{
  const s=read("src/components/ModuleShortcuts.tsx");
  assert.match(s,/href:"\/",label:"Core Dashboard",n:0/);
  assert.match(s,/n:INTELLIGENCE_MODULE.shortcut/);
  assert.match(s,/if\(plain&&armed\)\{\s*action=moduleSequenceAction/);
  assert.match(s,/navigationModuleForPath\(path\)/);
  assert.match(s,/e\.composedPath\(\)/);
  assert.match(s,/dirty\.current&&!window\.confirm/);
  assert.match(s,/\bif\(blocked\)return/);
  assert.match(s,/\bDate\.now\(\)\+2000/);
  assert.match(s,/\bG then I\b/);
});
