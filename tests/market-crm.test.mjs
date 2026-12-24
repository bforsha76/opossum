import test from "node:test";
import assert from "node:assert/strict";
import { pipelineMetrics, validId, validDate } from "../src/lib/market/model.ts";

test("Market date and identifier validation",()=>{
  assert.equal(validId("00000000-0000-4000-8000-000000000001"),true);
  assert.equal(validId("not-a-uuid"),false);
  assert.equal(validDate("2028-02-29"),true);
  assert.equal(validDate("2026-02-29"),false);
  assert.equal(validDate("0000-01-01"),false);
});
test("Pipeline metrics exclude archived parents and closed sales, and count only outstanding due follow-ups",()=>{
  const data={
    customers:[{id:"a",archived:false},{id:"b",archived:true}],
    opportunities:[
      {id:"1",customerId:"a",stage:"proposal",amount:"10000",probability:60},
      {id:"2",customerId:"a",stage:"qualified",amount:"5000",probability:20},
      {id:"3",customerId:"a",stage:"won",amount:"20000",probability:100},
      {id:"4",customerId:"a",stage:"lost",amount:"2000",probability:0},
      {id:"5",customerId:"b",stage:"lead",amount:"90000",probability:100},
      {id:"6",customerId:"a",stage:"lead",amount:"90000",probability:100,archived:true}
    ],
    activities:[
      {customerId:"a",opportunityId:"1",kind:"follow_up",date:"2026-12-23"},
      {customerId:"a",kind:"follow_up",date:"2026-12-21"},
      {customerId:"a",kind:"follow_up",date:"2026-12-24"},
      {customerId:"a",kind:"follow_up",date:"2026-12-21",completedAt:"2026-12-22"},
      {customerId:"b",kind:"follow_up",date:"2026-12-21"},
      {customerId:"a",opportunityId:"6",kind:"follow_up",date:"2026-12-21"},
      {customerId:"a",kind:"note",date:"2026-12-21"},
      {customerId:"a",kind:"follow_up",date:"2026-12-21",archived:true}
    ]
  };
  assert.deepEqual(pipelineMetrics(data,"2026-12-23"),{customers:1,open:2,value:15000,weighted:7000,won:1,followups:2});
});
