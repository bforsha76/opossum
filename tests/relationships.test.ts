import {
  addRelationship,
  deleteRelationship,
  loadRelationships,
  saveRelationships,
  migrateLegacyKnowledgeProjectRelationships,
  syncKnowledgeProjectRelationships,
} from "../src/lib/relationshipStore";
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
function installMemoryStorage() {
  const values = new Map<string, string>();

  const storage = {
    getItem(key: string): string | null {
      return values.get(key) ?? null;
    },

    setItem(key: string, value: string): void {
      values.set(key, String(value));
    },
  };

  const originalWindow = Object.getOwnPropertyDescriptor(
    globalThis,
    "window"
  );

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    writable: true,
    value: { localStorage: storage },
  });

  return {
    storage,

    restore(): void {
      if (originalWindow) {
        Object.defineProperty(
          globalThis,
          "window",
          originalWindow
        );
      } else {
        Reflect.deleteProperty(globalThis, "window");
      }
    },
  };
}
test("Creating a relationship saves it to shared storage", () => {
  const mock = installMemoryStorage();

  try {
    const created = addRelationship(
      entity("knowledge", "knowledge-1"),
      entity("projects", "project-1"),
      "related_to"
    );

    const saved = loadRelationships();

    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, created.id);
    assert.equal(saved[0].source.recordId, "knowledge-1");
    assert.equal(saved[0].target.recordId, "project-1");
  } finally {
    mock.restore();
  }
});

test("Creating the same relationship twice does not create a duplicate", () => {
  const mock = installMemoryStorage();

  try {
    const source = entity("knowledge", "knowledge-1");
    const target = entity("projects", "project-1");

    const first = addRelationship(source, target, "related_to");
    const second = addRelationship(source, target, "related_to");

    assert.equal(second.id, first.id);
    assert.equal(loadRelationships().length, 1);
  } finally {
    mock.restore();
  }
});

test("Deleting a relationship preserves unrelated relationships", () => {
  const mock = installMemoryStorage();

  try {
    const first = addRelationship(
      entity("knowledge", "knowledge-1"),
      entity("projects", "project-1"),
      "related_to"
    );

    const second = addRelationship(
      entity("knowledge", "knowledge-2"),
      entity("inventory", "item-1"),
      "references"
    );

    deleteRelationship(first.id);

    const saved = loadRelationships();

    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, second.id);
  } finally {
    mock.restore();
  }
});

test("Malformed saved JSON is rejected without being overwritten", () => {
  const mock = installMemoryStorage();
  const malformedData = "{invalid-json";

  try {
    mock.storage.setItem(
      "opossum-relationships-v1",
      malformedData
    );

    assert.throws(
      () => loadRelationships(),
      /invalid JSON/
    );

    assert.equal(
      mock.storage.getItem("opossum-relationships-v1"),
      malformedData
    );
  } finally {
    mock.restore();
  }
});
test("Legacy migration is idempotent", () => {
  const mock = installMemoryStorage();

  try {
    mock.storage.setItem(
      "opossum-knowledge-v1",
      JSON.stringify([
        {
          id: "knowledge-1",
          projectIds: ["project-1", "project-2"],
        },
      ])
    );

    const firstAdded =
      migrateLegacyKnowledgeProjectRelationships();

    assert.equal(firstAdded, 2);
    assert.equal(loadRelationships().length, 2);

    const secondAdded =
      migrateLegacyKnowledgeProjectRelationships();

    assert.equal(secondAdded, 0);
    assert.equal(loadRelationships().length, 2);

    assert.deepEqual(
      loadRelationships()
        .map((relationship) => relationship.target.recordId)
        .sort(),
      ["project-1", "project-2"]
    );
  } finally {
    mock.restore();
  }
});

test("Synchronization adds, retains, and removes project links", () => {
  const mock = installMemoryStorage();

  try {
    syncKnowledgeProjectRelationships("knowledge-1", [
      "project-1",
      "project-2",
    ]);

    assert.equal(loadRelationships().length, 2);

    // Saving the same selection again must not add duplicates.
    syncKnowledgeProjectRelationships("knowledge-1", [
      "project-1",
      "project-2",
    ]);

    assert.equal(loadRelationships().length, 2);

    // Deselecting project-1 should remove only that link.
    syncKnowledgeProjectRelationships("knowledge-1", [
      "project-2",
    ]);

    const saved = loadRelationships();

    assert.equal(saved.length, 1);
    assert.equal(
      saved[0].source.recordId,
      "knowledge-1"
    );
    assert.equal(
      saved[0].target.recordId,
      "project-2"
    );
  } finally {
    mock.restore();
  }
});

test("Synchronization preserves other records' relationships", () => {
  const mock = installMemoryStorage();

  try {
    const unrelated = addRelationship(
      entity("knowledge", "other-knowledge"),
      entity("projects", "other-project"),
      "related_to"
    );

    syncKnowledgeProjectRelationships("knowledge-1", [
      "project-1",
    ]);

    const saved = loadRelationships();

    assert.equal(saved.length, 2);

    assert.ok(
      saved.some(
        (relationship) => relationship.id === unrelated.id
      )
    );

    assert.ok(
      saved.some(
        (relationship) =>
          relationship.source.recordId === "knowledge-1" &&
          relationship.target.recordId === "project-1"
      )
    );
  } finally {
    mock.restore();
  }
});
test("Storage rejects invalid relationship directions without overwriting saved data", () => {
  const mock = installMemoryStorage();

  try {
    const existing = addRelationship(
      entity("knowledge", "knowledge-1"),
      entity("projects", "project-1"),
      "related_to"
    );

    const invalidRelationship = {
      id: "invalid-direction-test",
      source: entity("projects", "project-1"),
      target: entity("projects", "project-2"),
      relationshipType: "uses_material" as const,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    assert.throws(
      () =>
        saveRelationships([
          ...loadRelationships(),
          invalidRelationship,
        ]),
      /module direction is not allowed/
    );

    const saved = loadRelationships();

    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, existing.id);
  } finally {
    mock.restore();
  }
});

test("Storage rejects unsupported relationship types without overwriting saved data", () => {
  const mock = installMemoryStorage();

  try {
    const existing = addRelationship(
      entity("knowledge", "knowledge-1"),
      entity("projects", "project-1"),
      "related_to"
    );

    const invalidRelationship = {
      id: "unsupported-type-test",
      source: entity("knowledge", "knowledge-2"),
      target: entity("projects", "project-2"),
      relationshipType: "not_a_supported_type" as OpossumRelationshipType,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    assert.throws(
      () =>
        saveRelationships([
          ...loadRelationships(),
          invalidRelationship,
        ]),
      /Cannot save invalid Opossum relationships/
    );

    const saved = loadRelationships();

    assert.equal(saved.length, 1);
    assert.equal(saved[0].id, existing.id);
  } finally {
    mock.restore();
  }
});