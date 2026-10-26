import test from "node:test";
import assert from "node:assert/strict";

import {
  isRelationshipAllowed,
} from "../src/types/relationships";

import type {
  OpossumModule,
  OpossumRelationshipType,
} from "../src/types/relationships";

function entity(module: OpossumModule, recordId: string) {
  return { module, recordId };
}

function checkRelationship(
  source: OpossumModule,
  target: OpossumModule,
  relationshipType: OpossumRelationshipType
): boolean {
  return isRelationshipAllowed(
    entity(source, "source-record"),
    entity(target, "target-record"),
    relationshipType
  );
}

test("Projects can use Inventory materials", () => {
  assert.equal(
    checkRelationship("projects", "inventory", "uses_material"),
    true
  );
});

test("Inventory cannot point to Projects using uses_material", () => {
  assert.equal(
    checkRelationship("inventory", "projects", "uses_material"),
    false
  );
});

test("Inventory can identify its Suppliers", () => {
  assert.equal(
    checkRelationship("inventory", "suppliers", "supplied_by"),
    true
  );
});

test("Projects can reference Estimates", () => {
  assert.equal(
    checkRelationship("projects", "estimate", "uses_estimate"),
    true
  );
});

test("Knowledge can be related to Projects", () => {
  assert.equal(
    checkRelationship("knowledge", "projects", "related_to"),
    true
  );
});

test("Projects cannot target Knowledge using supports_project", () => {
  assert.equal(
    checkRelationship("projects", "knowledge", "supports_project"),
    false
  );
});

test("References can connect Knowledge to Inventory", () => {
  assert.equal(
    checkRelationship("knowledge", "inventory", "references"),
    true
  );
});

test("Projects-to-Projects uses_material is rejected", () => {
  assert.equal(
    checkRelationship("projects", "projects", "uses_material"),
    false
  );
});
