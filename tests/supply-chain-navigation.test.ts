import assert from "node:assert/strict";
import test from "node:test";
import { OPOSSUM_MODULES, SUPPLY_CHAIN_SECTIONS, getModuleDefinition, isModulePath, moduleShortcut, supplyChainSectionForPath, topLevelModuleForPath } from "../src/lib/config/modules";

test("only Supply Chain is a top-level module; other names and legacy subarea routes are retained", () => {
  assert.deepEqual(OPOSSUM_MODULES.map(m => m.name), ["Projects", "Knowledge", "Estimates", "Supply Chain", "Maker", "Market", "Finance", "People", "Engineering"]);
  assert.deepEqual(SUPPLY_CHAIN_SECTIONS.map(m => m.href), ["/inventory", "/suppliers"]);
  assert.equal(getModuleDefinition("inventory").name, "Inventory");
  assert.equal(getModuleDefinition("suppliers").name, "Suppliers");
});
test("legacy deep links select Supply Chain without matching unrelated routes", () => {
  for (const path of ["/inventory", "/inventory/register", "/suppliers", "/suppliers/price-book", "/supply-chain"]) {
    assert.equal(topLevelModuleForPath(path)?.key, "supply-chain");
  }
  assert.equal(supplyChainSectionForPath("/inventory/register")?.key, "inventory");
  assert.equal(supplyChainSectionForPath("/suppliers/price-book")?.key, "suppliers");
  assert.equal(topLevelModuleForPath("/inventory-other"), undefined);
  assert.equal(topLevelModuleForPath("/engineering")?.key, "engineering");
  assert.equal(isModulePath("/projects", "/"), false);
});
test("shortcuts remain unique and follow the approved Core process order", () => {
  const shortcuts = Object.fromEntries(OPOSSUM_MODULES.map(m => [m.key, moduleShortcut(m)]));
  assert.deepEqual(shortcuts, {market:1, estimate:2, "supply-chain":3, projects:4, engineering:5, maker:6, people:7, finance:8, knowledge:9});
  assert.equal(new Set(Object.values(shortcuts)).size, 9);
});
