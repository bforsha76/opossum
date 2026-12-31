"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { stripTypeScriptTypes } = require("node:module");
const root = path.join(__dirname,"..");
const read = p => fs.readFileSync(path.join(root,p),"utf8");
const load = p => import("data:text/javascript;base64,"+Buffer.from(stripTypeScriptTypes(read(p))).toString("base64"));
const ts = require(require.resolve("typescript",{paths:[root]}));
const rel = {
  core:"src/components/CoreDashboard.tsx",
  panel:"src/components/CoreIntelligenceQuickAccess.tsx",
  prefs:"src/components/DashboardPanels.tsx",
  config:"src/lib/config/intelligence.ts",
  registry:"src/lib/config/modules.ts",
  route:"src/app/intelligence/page.tsx",
};
const panel = read(rel.panel);
const options = {jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true,isolatedModules:true};
test("changed quick-access sources transpile without syntax errors",()=>{
  for(const name of ["core","panel","prefs","config","route"]){
    const result=ts.transpileModule(read(rel[name]),{fileName:rel[name],compilerOptions:options,reportDiagnostics:true});
    assert.deepEqual((result.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error).map(d=>ts.flattenDiagnosticMessageText(d.messageText,"\n")),[],rel[name]);
  }
});
test("all ten routes round-trip through the shared allowlisted section selector",async()=>{
  const [c,m]=await Promise.all([load(rel.config),load(rel.registry)]);
  for(const s of c.INTELLIGENCE_SECTIONS){
    const url=new URL(m.INTELLIGENCE_MODULE.href+c.intelligenceSectionQuery(s.id),"https://example.test");
    assert.equal(url.pathname,"/intelligence");
    assert.equal(c.selectIntelligenceSection(url.searchParams.get("section")??undefined).id,s.id);
  }
  assert.equal(c.intelligenceSectionQuery("command"),"");
  assert.equal(c.intelligenceSectionQuery("operations"),"?section=operations");
});
test("Core panel and protected Intelligence navigation construct URLs from the same module and section registry",()=>{
  for(const s of [panel,read(rel.route)]){
    assert.match(s,/href=\{INTELLIGENCE_MODULE.href \+ intelligenceSectionQuery\(section.id\)\}/);
    assert.match(s,/prefetch=\{false\}/);
  }
  assert.match(read(rel.route),/const access = await requireCurrentWorkspace\(\);[\s\S]*const selected = selectIntelligenceSection/);
});
test("Core mounts only one navigation panel in its existing preference slot",()=>{
  const s=read(rel.core);
  assert.equal((s.match(/<CoreIntelligenceQuickAccess\b/g)||[]).length,1);
  assert.match(s,/aiCommand:<CoreIntelligenceQuickAccess \/>/);
  assert.doesNotMatch(s,/\bAICommandCenter\b|commandCenterPreview/);
  assert.match(read(rel.prefs),/aiCommand: "Intelligence Quick Access"/);
  assert.match(read(rel.prefs),/opossum\.dashboard\.panels\.\$\{workspaceId\}\.\$\{userId\}/);
  assert.match(read(rel.prefs),/visible: id !== "projectGantt"/);
});
test("quick access is presentation-only, with no execution or context-loading surface",()=>{
  assert.doesNotMatch(panel,/\bfetch\s*\(|\buseEffect\b|\buseState\b|\bAICommandCenter\b|\bworkspaceId\b|\bprivateAllowed\b|\bpreviewEnabled\b|<button\b|localStorage|\/api\//);
  assert.match(panel,/section.status === "Integrated"/);
  assert.match(panel,/id="assistant"/);
  assert.match(panel,/aria-labelledby="core-intelligence-heading"/);
  assert.match(panel,/G then I/);
});
test("rendered quick-access component presents exactly four proper links, without prefetch or planned controls",async()=>{
  const React=require(require.resolve("react",{paths:[root]}));
  const runtime=require(require.resolve("react/jsx-runtime",{paths:[root]}));
  const {renderToStaticMarkup}=require(require.resolve("react-dom/server",{paths:[root]}));
  const [c,m]=await Promise.all([load(rel.config),load(rel.registry)]);
  const links=[];
  const mocks={
    react:React,"react/jsx-runtime":runtime,
    "next/link":({href,prefetch,children,...props})=>{links.push({href,prefetch});return React.createElement("a",{href,...props},children);},
    "@/components/ui/ModuleIcon":props=>React.createElement("span",{"data-icon":props.moduleKey}),
    "@/lib/config/modules":m,"@/lib/config/intelligence":c,
  };
  const mod={exports:{}};
  const code=ts.transpileModule(panel,{fileName:rel.panel,compilerOptions:options}).outputText;
  vm.runInNewContext(code,{module:mod,exports:mod.exports,require:id=>{assert.ok(Object.hasOwn(mocks,id),"Unexpected import: "+id);return mocks[id];}});
  const html=renderToStaticMarkup(React.createElement(mod.exports.default));
  assert.deepEqual(links,["/intelligence","/intelligence?section=evidence","/intelligence?section=briefs","/intelligence?section=operations"].map(href=>({href,prefetch:false})));
  for(const label of ["Command Center","Evidence &amp; Context","Priority Briefs","Operations","Conversation preview","gated evidence","G then I"])assert.ok(html.includes(label),label);
  assert.match(html,/data-icon="intelligence"/);
  assert.doesNotMatch(html,/section=(approvals|providers|workflows|usage|evaluation|audit)|<button/);
});
