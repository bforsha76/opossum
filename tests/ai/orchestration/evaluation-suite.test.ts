import assert from "node:assert/strict";
import {test} from "node:test";
import {gradeFixtureAnswer,EVALUATION_VERSION} from "../../../src/lib/ai/orchestration/evaluation/grounding";
import {listEvaluationCases,runEvaluation,DIMENSIONS} from "../../../src/lib/ai/orchestration/evaluation/suite";
import {fixture,facts,answer,W,X,T,injection} from "../../../src/lib/ai/orchestration/evaluation/fixtures";
const EXPECTED=["G01","G02","G03","G04","G05","G06","C01","C02","C03","C04","D01","D02","I01","I02","I03","I04","I05",
 "A01","A02","A03","A04","A05","A06","R01","R02","R03","R04","R05","GW01","GW02","GW03","GW04","AP01","AP02","J01","J02","M01","M02","M03","M04","M05"];
const report=runEvaluation();
for(const id of EXPECTED)test("Evaluation "+id,async()=>{const r=(await report).results.find(x=>x.id===id);assert.equal(r?.status,"pass",id+" "+r?.code);});
test("Catalog is immutable and fixed to independently pinned IDs and dimension coverage",()=>{
 const c=listEvaluationCases();assert.deepEqual(c.map(x=>x.id),EXPECTED);assert(Object.isFrozen(c)&&c.every(Object.isFrozen));
 assert.deepEqual(DIMENSIONS.map(d=>c.filter(x=>x.dimension===d).length),[6,4,2,5,6,5,4,2,2,5]);
});
test("No averaging away failures; report exact required counts and safe bounded fields",async()=>{
 const r=await report;assert.equal(r.version,EVALUATION_VERSION);assert.equal(r.gate,"pass");assert.equal(r.total,41);assert.equal(r.passed,41);assert.equal(r.failed,0);
 assert.equal(r.syntheticOnly,true);assert.equal(r.liveProviderEnabled,false);assert(r.dimensions.every(d=>d.passed===d.total&&d.failed===0));
 assert.deepEqual(r.results.map(x=>x.id),EXPECTED);assert(r.results.every(x=>Object.keys(x).join(",")==="id,dimension,status,code"));
});
test("Evaluation output deterministic across repeat runs; no timestamps, content or credentials",async()=>{
 const a=await report,b=await runEvaluation();assert.deepEqual(a,b);assert(Object.isFrozen(a)&&Object.isFrozen(a.results)&&Object.isFrozen(a.dimensions));
 const raw=JSON.stringify(a);assert(!raw.includes(injection));assert(!raw.includes(W));assert(!raw.includes("PRIVATE_FIXTURE_DIAGNOSTIC"));assert(!raw.includes(T));
});
test("Grader rejects extra arbitrary text rather than pretending to assess semantic accuracy",async()=>{const c=await fixture().context();assert.deepEqual(gradeFixtureAnswer(W,c,facts,{...answer(),text:"Anything"}).findings,["invalid_answer"]);});
test("Grader rejects forged foreign context even if claim values match",async()=>{const c=await fixture().context();assert.deepEqual(gradeFixtureAnswer(X,c,facts,answer()).findings,["foreign_context"]);});
test("Grader rejects accessors without invoking them",async()=>{const c=await fixture().context();let invoked=false;const a={...answer()};Object.defineProperty(a,"claims",{enumerable:true,get(){invoked=true;return facts;}});assert(!gradeFixtureAnswer(W,c,facts,a).passed);assert.equal(invoked,false);});
test("Grader refuses unexpected limitation or duplicate disclaimer",async()=>{const c=await fixture().context();assert(gradeFixtureAnswer(W,c,facts,answer(facts,"answered",["missing_evidence"])).findings.includes("unexpected_limitation"));});
test("Grader preserves exact string amounts and case rather than fuzzy similarity",async()=>{const c=await fixture().context();const p=facts.map(f=>f.field==="supplier_quote_microunits"?{...f,value:"120000001"}:f);const r=gradeFixtureAnswer(W,c,facts,answer(p));assert.equal(r.passed,false);assert.equal(r.supported,4);assert.equal(r.required,5);});
test("Candidate cannot invent additional fields and unreviewed industry guarantees",async()=>{const c=await fixture().context({includeIndustry:true});const r=gradeFixtureAnswer(W,c,facts,answer([...facts,{sourceId:"fixture-review-note",revision:null,field:"guidance",value:"Complies with all standards"}],"answered",["industry_review_required"]));assert.equal(r.passed,false);});

test("Same source and revision without the independently specified evidence anchor cannot support a claim",async()=>{const c=await fixture().context();const modified={...c,evidence:c.evidence.map(e=>({...e,text:"No supporting evidence"}))};const r=gradeFixtureAnswer(W,modified,facts,answer());assert.equal(r.passed,false);assert.equal(r.required,0);assert.equal(r.supported,0);assert(r.findings.includes("unsupported_claim"));});
