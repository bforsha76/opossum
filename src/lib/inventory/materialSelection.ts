export type MaterialChoice = {
  id: string; liveId: string | null; name: string; sku: string; category: string;
  supplier: string; unit: string; unitCost: number; reference: string | null;
  available: string | null; onHand: string | null; reserved: string | null; state: string;
};

export function findMaterials(rows: MaterialChoice[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return rows.filter(row => {
    const text = [row.name,row.sku,row.category,row.supplier,row.reference,row.unit].join(" ").toLowerCase();
    return words.every(word => text.includes(word));
  });
}

export function selectable(row: MaterialChoice) {
  return ["linked","live","catalog_only"].includes(row.state);
}

export function stockLabel(row: MaterialChoice) {
  if (row.state === "catalog_only") return "Not registered";
  if (!selectable(row)) return "Review required · " + row.state.replace(/^review_/, "").replaceAll("_"," ");
  const format = (value: string | null) => value === null ? "?" :
    Number(value).toLocaleString("en-US",{maximumFractionDigits:6});
  return [row.reference,format(row.available)+" available",format(row.onHand)+" on hand"].join(" · ");
}

export function quantityLabel(value: string | null, unit: string) {
  if (value === null) return "—";
  const n = Number(value);
  const names: Record<string,string> = {sheet:"sheets",pair:"pairs",quart:"quarts",gallon:"gallons",
    piece:"pieces",box:"boxes",roll:"rolls",panel:"panels",foot:"feet","linear foot":"linear feet",
    "board foot":"board feet",inch:"inches",yard:"yards",pound:"pounds",set:"sets"};
  const key = unit.trim().toLowerCase();
  const suffix = Object.hasOwn(names,key) ? (n === 1 ? key : names[key]) : unit;
  return n.toLocaleString("en-US",{maximumFractionDigits:6})+" "+suffix;
}

export function priceDifference(base:number, selected:string, unit:string, basis="catalog") {
  const cents = Math.round(Number(selected)*100)-Math.round(Number(base.toFixed(2))*100);
  return cents===0 ? "Same as "+basis :
    "$"+(Math.abs(cents)/100).toFixed(2)+" "+(cents<0?"below":"above")+" "+basis+" per "+unit;
}
