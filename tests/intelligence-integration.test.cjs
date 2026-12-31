"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { stripTypeScriptTypes } = require("node:module");
const root = path.join(__dirname, "..");
const read = p => fs.readFileSync(path.join(root,p),"utf8");
const load = p => import("data:text/javascript;base64,"+Buffer.from(stripTypeScriptTypes(read(p))).toString("base64"));
const ts = require(require.resolve("typescript", { paths: [root] }));
const files = [
  "src/app/intelligence/page.tsx", "src/app/page.tsx",
  "src/components/AICommandCenter.tsx", "src/components/CoreDashboard.tsx",
  "src/components/DashboardPanels.tsx", "src/lib/config/intelligence.ts",
];
const ai = read(files[2]), route = read(files[0]), core = read(files[3]);
test("changed TypeScript/TSX sources transpile without syntax diagnostics", () => {
  for (const file of files) {
    const result = ts.transpileModule(read(file), {
      fileName: file, reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, isolatedModules: true },
    });
    const errors = (result.diagnostics || []).filter(d => d.category === ts.DiagnosticCategory.Error);
    assert.deepEqual(errors.map(d=>ts.flattenDiagnosticMessageText(d.messageText,"\n")), [], file);
  }
});
test("four active sections and six planned ones; invalid requests still select command", async () => {
  const m = await load(files[5]);
  assert.deepEqual(m.INTELLIGENCE_SECTIONS.filter(s=>s.status==="Integrated").map(s=>s.id), ["command","evidence","briefs","operations"]);
  assert.deepEqual(m.INTELLIGENCE_SECTIONS.filter(s=>s.status==="Planned interface").map(s=>s.id), ["approvals","providers","workflows","usage","evaluation","audit"]);
  for(const value of [undefined, "wrong", ["evidence","operations"]])assert.equal(m.selectIntelligenceSection(value).id,"command");
});
test("server session/workspace authorization is first; original evidence gate and owner/admin boundary", () => {
  assert.match(route,/const access = await requireCurrentWorkspace\(\);[\s\S]*const selected = selectIntelligenceSection/);
  assert.match(route,/selected.status === "Integrated" \? \([\s\S]*<AICommandCenter/);
  assert.match(route,/key=\{\x60\$\{access.workspaceId\}:\$\{access.userId\}\x60\}/);
  assert.match(route,/workspaceId=\{access.workspaceId\}/);
  assert.match(route,/section=\{selected.id\}/);
  assert.match(route,/previewEnabled=\{commandCenterPreviewEnabled\(process.env\)\}/);
  assert.match(route,/privateAllowed=\{access.role === "owner" \|\| access.role === "admin"\}/);
  assert.doesNotMatch(route,/\bfetch\s*\(|\bdb\.query|["']use client["']/);
});
test("one mount site for each existing AI panel, gated evidence and tab-specific rendering", () => {
  assert.match(ai,/section === "command" && commandInterface/);
  assert.match(ai,/section === "evidence" && \([\s\S]*\{moduleContext\}[\s\S]*\{previewEnabled \? \(\s*<CommandCenterEvidencePanel workspaceId=\{workspaceId\} privateAllowed=\{privateAllowed\}/);
  assert.match(ai,/section === "briefs" && \(\s*<WorkspacePriorityBriefPanel[^>]+workspaceId=\{workspaceId\}/);
  assert.match(ai,/section === "operations" && \([\s\S]*\{liveBusinessOverview\}[\s\S]*\{operationalInsights\}[\s\S]*\{executiveSummary\}[\s\S]*<OperationalReadinessPanel[^>]+workspaceId=\{workspaceId\}/);
  for(const panel of ["CommandCenterEvidencePanel","WorkspacePriorityBriefPanel","OperationalReadinessPanel"])
    assert.equal((ai.match(new RegExp("<"+panel+"\\b","g"))||[]).length,1,panel);
  assert.match(ai,/id="assistant" className="[^"]*opsm-ai-obsidian/);
});
test("business context keeps its workspace scope, no cache, and abort cleanup", () => {
  assert.match(ai,/const loadBusinessContext = section === "evidence" \|\| section === "operations"/);
  assert.match(ai,/if \(!loadBusinessContext\) return;/);
  assert.match(ai,/\/api\/ai\/business-context\?workspaceId=\$\{encodeURIComponent\(workspaceId\)\}/);
  assert.match(ai,/signal: controller.signal,\s*cache: "no-store"/);
  assert.match(ai,/controller.abort\(\)/);
  assert.match(ai,/\[workspaceId, loadBusinessContext\]/);
  assert.match(ai,/setSelectedTaskMetric\("overdue"\)/);
  assert.match(ai,/taskDetailsRef.current\?\.scrollIntoView/);
});
test("conversation still local, with industry reference retrieval and truthful preview labels", () => {
  assert.match(ai,/content: buildPreviewWithIndustryReferences\(text\)/);
  assert.match(ai,/searchIndustryFoundation\(prompt, \{ limit: 2 \}\)/);
  assert.match(ai,/Simulated responses/);
  assert.match(ai,/aren&apos;t sent to an AI service/);
  assert.equal((ai.match(/\bfetch\s*\(/g)||[]).length,1);
});
test("Core only mounts normal dashboard and Intelligence quick access; existing business surfaces remain", () => {
  assert.doesNotMatch(core,/\bAICommandCenter\b|renderPanels=|commandCenterPreview/);
  assert.doesNotMatch(read(files[1]),/commandCenterPreview/);
  assert.match(core,/<DashboardPanels layout=\{panelLayout\}/);
  assert.match(core,/aiCommand:<CoreIntelligenceQuickAccess \/>/);
  for(const name of ["BusinessKpis","ActionCenter","QuickActions","ProjectPortfolio","CoreProjectGantt","BusinessCalendar"])
    assert.match(core,new RegExp("<"+name+"\\b"),name);
  assert.match(core,/recentActivity:activityPanel/);
  assert.match(core,/moduleLauncher,/);
});
// Execute the actual pure preference reader with a controlled localStorage stand-in.
function preferences(value) {
  const source = read(files[4]);
  const start = source.indexOf("const panelLabels =");
  const end = source.indexOf("export function useDashboardPanels");
  assert.ok(start>=0 && end>start);
  const compiled = stripTypeScriptTypes(source.slice(start,end));
  const result = vm.runInNewContext(compiled+'\nJSON.stringify(readPreferences("key"))', {
    localStorage: {getItem: () => value===null ? null : JSON.stringify(value)},
  });
  return JSON.parse(result);
}
test("Core preferences keep non-AI visibility, order and icon-only toggle; retired panels removed", () => {
  const original = [
    {id:"moduleContext",visible:true},
    {id:"moduleLauncher",visible:true,showModuleText:false},
    {id:"liveBusinessOverview",visible:true},
    {id:"projectGantt",visible:true},
    {id:"aiCommand",visible:false},
    {id:"operationalInsights",visible:false},
    {id:"atAGlance",visible:false},
    {id:"executiveSummary",visible:true},
    {id:"systemStatus",visible:true},
  ];
  const remaining = original.filter(p=>!["moduleContext","liveBusinessOverview","operationalInsights","executiveSummary"].includes(p.id));
  const result = preferences(original);
  assert.equal(result.length,10);
  assert.deepEqual(result.filter(p=>remaining.some(r=>r.id===p.id)),remaining);
  assert.equal(new Set(result.map(p=>p.id)).size,10);
});
test("default and legacy preferences still keep Gantt opt-in; retired panel IDs never render", () => {
  for(const value of [null, ["moduleContext","liveBusinessOverview","atAGlance","operationalInsights","executiveSummary","systemStatus","recentActivity"].map(id=>({id,visible:true}))]){
    const result = preferences(value);
    assert.equal(result.length,10);
    assert.equal(result.find(p=>p.id==="projectGantt").visible,false);
    assert.equal(result.find(p=>p.id==="aiCommand").visible,true);
    assert.ok(!result.some(p=>["moduleContext","liveBusinessOverview","operationalInsights","executiveSummary"].includes(p.id)));
  }
});
test("rendered section isolation and evidence gate, using real React with mocked child panel surfaces", () => {
  const React = require(require.resolve("react", {paths:[root]}));
  const { renderToStaticMarkup } = require(require.resolve("react-dom/server",{paths:[root]}));
  const runtime = require(require.resolve("react/jsx-runtime",{paths:[root]}));
  const marker = name => props => React.createElement("div", {
    "data-test-panel": name,
    "data-workspace": props.workspaceId,
    "data-private": props.privateAllowed === undefined ? undefined : String(props.privateAllowed),
  }, name);
  const mocks = {
    react: React, "react/jsx-runtime": runtime,
    "next/link": props => React.createElement("a", {href:props.href},props.children),
    "@/lib/ai/industryFoundation": {searchIndustryFoundation:()=>[]},
    "@/components/ai/CommandCenterEvidencePanel": marker("evidence"),
    "@/components/ai/WorkspacePriorityBriefPanel": marker("briefs"),
    "@/components/ai/OperationalReadinessPanel": marker("operations"),
  };
  const code=ts.transpileModule(ai,{fileName:files[2],compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,esModuleInterop:true}}).outputText;
  const mod={exports:{}};
  const fakeRequire=id=>{assert.ok(Object.hasOwn(mocks,id),"Unexpected dependency: "+id);return mocks[id];};
  vm.runInNewContext(code,{module:mod,exports:mod.exports,require:fakeRequire});
  const C=mod.exports.default;
  const render=(section,previewEnabled,privateAllowed=false)=>renderToStaticMarkup(React.createElement(C,{workspaceId:"sample-workspace",section,previewEnabled,privateAllowed}));
  const cmd=render("command",true);
  assert.match(cmd,/Simulated responses/);assert.match(cmd,/Send prompt/);assert.doesNotMatch(cmd,/data-test-panel=/);
  const evOff=render("evidence",false);
  assert.match(evOff,/isolated evidence preview is not enabled/);assert.match(evOff,/Module context/);assert.doesNotMatch(evOff,/data-test-panel=/);
  const evOn=render("evidence",true,true);
  assert.match(evOn,/data-test-panel="evidence" data-workspace="sample-workspace" data-private="true"/);
  assert.equal((evOn.match(/data-test-panel=/g)||[]).length,1);
  assert.match(render("evidence",true,false),/data-private="false"/);
  const briefs=render("briefs",true);
  assert.match(briefs,/data-test-panel="briefs" data-workspace="sample-workspace"/);
  assert.equal((briefs.match(/data-test-panel=/g)||[]).length,1);
  const ops=render("operations",true);
  assert.match(ops,/Live Business Overview/);assert.match(ops,/Operational Insights/);assert.match(ops,/Executive Operational Summary/);
  assert.match(ops,/data-test-panel="operations" data-workspace="sample-workspace"/);
  assert.equal((ops.match(/data-test-panel=/g)||[]).length,1);
});
