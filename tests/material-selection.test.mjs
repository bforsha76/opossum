import test from "node:test";
import assert from "node:assert/strict";
import {findMaterials,stockLabel,selectable} from "../src/lib/inventory/materialSelection.ts";
const item={name:"Walnut veneer",sku:"PLY-01",category:"Sheet goods",unit:"sheet",
 supplier:"Central Lumber",reference:"INV-000001",state:"linked",available:"0.000000",onHand:"2.000000"};
test("Search combines name, SKU, supplier, category, reference and unit",()=>{
 assert.deepEqual(findMaterials([item]," wALNut  Ply-01 central Goods inv-000001 sheet "),[item]);
 assert.deepEqual(findMaterials([item],"maple"),[]);
});
test("Unavailable stock and unregistered materials are distinct",()=>{
 assert.equal(stockLabel(item),"INV-000001 · 0 available · 2 on hand");
 assert.equal(stockLabel({...item,state:"catalog_only",available:null}),"Not registered");
 assert.match(stockLabel({...item,state:"live",available:"1.125000"}),/1\.125 available/);
});
test("Review conflicts and unrecognized states cannot be selected",()=>{
 for(const state of ["review_historical_match","review_link_changed","review_unit","unknown"])
   assert.equal(selectable({...item,state}),false);
 for(const state of ["linked","live","catalog_only"]) assert.equal(selectable({...item,state}),true);
});

import {priceDifference,quantityLabel} from "../src/lib/inventory/materialSelection.ts";
test("Unit labels preserve precision, unknown stock and unit abbreviations",()=>{
 assert.equal(quantityLabel("1.000000","Sheet"),"1 sheet");
 assert.equal(quantityLabel("2","Sheet"),"2 sheets");
 assert.equal(quantityLabel("0","sheet"),"0 sheets");
 assert.equal(quantityLabel("1.125001","board ft"),"1.125001 board ft");
 assert.equal(quantityLabel(null,"Sheet"),"—");
});
test("Supplier comparisons use the selected price and the correct basis",()=>{
 assert.equal(priceDifference(135,"130.00","sheet"),"$5.00 below catalog per sheet");
 assert.equal(priceDifference(135,"140","sheet"),"$5.00 above catalog per sheet");
 assert.equal(priceDifference(135,"135","sheet"),"Same as catalog");
 assert.equal(priceDifference(15.4,"15.39","pair","inventory"),"$0.01 below inventory per pair");
});
