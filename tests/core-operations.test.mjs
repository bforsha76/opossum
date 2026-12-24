import test from "node:test";
import assert from "node:assert/strict";
import { rangeIsValid, scheduleHealth } from "../src/lib/dashboard/operations.ts";
test("CORE accepts real inclusive date ranges only", () => {
  assert.equal(rangeIsValid("2026-12-23","2026-12-01","2027-01-10"),true);
  assert.equal(rangeIsValid("2026-02-30","2026-12-01","2027-01-10"),false);
  assert.equal(rangeIsValid("0000-01-01","2026-12-01","2027-01-10"),false);
  assert.equal(rangeIsValid("2026-12-23","2027-01-10","2026-12-01"),false);
  assert.equal(rangeIsValid("2026-12-23","2026-01-01","2027-01-01"),false);
});
test("Schedule health depends on real due date and hold status",()=>{
  const today="2026-12-23", soon="2026-12-30";
  for(const [status,due,expected] of [
    ["active","2026-12-22","Overdue"],["active",today,"Due soon"],
    ["active",soon,"Due soon"],["active","2026-12-31","On schedule"],
    ["planning",null,"No due date"],["on_hold","2026-12-22","On hold"]
  ]) assert.equal(scheduleHealth({status,due},today,soon),expected);
});
