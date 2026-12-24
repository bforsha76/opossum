import assert from "node:assert/strict";
import test from "node:test";
import { projectCadMetadataCsv } from "../src/lib/engineering/projectCadMetadata";

test("exports project and workspace metadata without invented drawing information", () => {
  assert.equal(projectCadMetadataCsv({
    workspaceName: "Fibonatree", projectReference: "P-001", projectName: 'Desk, 48"',
  }), '"COMPANY_NAME","PROJECT_NUMBER","PROJECT_NAME"\r\n"Fibonatree","P-001","Desk, 48"""\r\n');
});
test("empty project number remains blank; formula-like text is escaped", () => {
  for (const value of ["=1+1", "  +SUM(A1)", "-1", "@SUM(A1)", "\tHello", "\nHello"]) {
    assert.equal(projectCadMetadataCsv({
      workspaceName: "A", projectReference: null, projectName: value,
    }), '"COMPANY_NAME","PROJECT_NUMBER","PROJECT_NAME"\r\n"A","","\'' + value + '"\r\n');
  }
});
