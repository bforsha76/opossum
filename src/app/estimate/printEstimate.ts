import type { Estimate } from "./EstimatesClient";

type Template = "customer" | "internal";

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (value: string | undefined) => value == null ? "—" : currency.format(Number(value));

function escapeText(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function quotePage(quote: Estimate, template: Template): string {
  const internal = template === "internal";
  const project = [quote.projectReference, quote.projectName].filter(Boolean).join(" · ");
  const lineTable = internal ? `<h2>Cost lines</h2><table><thead><tr>
    <th>Line</th><th>Description</th><th>Quantity</th><th>Unit cost</th><th>Cost</th>
    </tr></thead><tbody>${quote.lines.map((line, index) => `<tr><td>${index + 1}</td>
    <td>${escapeText(line.description)}<small>${escapeText(line.category)}${line.shopProcess
      ? " · " + escapeText([line.shopProcess, line.workQuantity, line.workUnit].filter(Boolean).join(" ")) : ""}</small>${(line.group?.parts ?? []).map(part =>
      `<small>${escapeText(part.description)} · ${escapeText(String(part.quantity))} ${escapeText(part.unit)} · ${money(part.extendedCost)}</small>`).join("")}</td>
    <td>${escapeText(String(line.quantity))} ${escapeText(line.unit)}</td>
    <td>${money(line.unitCost)}</td><td>${money(line.extendedCost)}</td></tr>`).join("")}</tbody></table>
    <dl>${[["Direct cost", money(quote.directCost)], ["Overhead", money(quote.overheadCost)],
      ["Total cost", money(quote.totalCost)], ["Estimated profit", money(quote.estimatedProfit)],
      ["Estimated margin", escapeText(quote.estimatedMarginPercent) + "%"]].map(([label, amount]) =>
        `<div><dt>${label}</dt><dd>${amount}</dd></div>`).join("")}</dl>` : "";
  return `<header><strong>${internal ? "Internal cost worksheet" : "Customer estimate"}</strong>
    <p>${escapeText(quote.reference_number)} · Revision ${escapeText(quote.revision)} · ${quote.status === "reviewed" ? "Reviewed" : "Draft"}</p>
    <h1>${escapeText(quote.title)}</h1>${project ? `<p>${escapeText(project)}</p>` : ""}
    <p>Estimate date · ${new Date(quote.updatedAt).toLocaleDateString("en-US", { dateStyle: "long" })}</p></header>
    ${internal && quote.description ? `<h2>Scope notes</h2><p class="notes">${escapeText(quote.description)}</p>` : ""}
    ${lineTable}<div class="price"><span>Estimated price</span><b>${money(quote.estimatedPrice)}</b></div>`;
}

const stylesheet = `
  * { box-sizing: border-box } body { margin: 0; background: #eef2f4; color: #172b38; font: 14px/1.5 Arial, sans-serif }
  nav { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; justify-content: center; padding: 14px; background: #152d3e; color: white }
  select,button { font: inherit; padding: 7px 12px; border: 1px solid #9aafb3; border-radius: 5px } button { cursor: pointer }
  main { max-width: 8.5in; margin: 24px auto; padding: .55in; background: white; overflow-wrap: anywhere }
  header { border-bottom: 2px solid #367765; padding-bottom: 14px } header strong { color: #226350 }
  h1 { font-size: 28px; margin: 8px 0 } h2 { font-size: 17px; margin-top: 24px } p { margin: 6px 0 }
  .notes { white-space: pre-wrap } table { width: 100%; border-collapse: collapse; font-size: 12px } thead { display: table-header-group }
  th,td { text-align: left; vertical-align: top; padding: 7px 4px; border-bottom: 1px solid #ccd5d6 }
  td:nth-last-child(-n+2),th:nth-last-child(-n+2) { text-align: right } tr { break-inside: avoid } small { display: block; color: #486371 }
  dl,.price { break-inside: avoid } dl { margin-left: auto; max-width: 320px } dl div,.price { display: flex; justify-content: space-between; gap: 16px }
  .price { margin-top: 24px; padding-top: 12px; border-top: 2px solid #367765; font-size: 20px }
  @page { margin: .55in } @media print { body { background: white } main { margin: 0; padding: 0; max-width: none } nav { display: none } }
`;

export async function openEstimatePrint(workspaceId: string, estimateId: string, revision: string) {
  const preview = window.open("", "_blank");
  if (!preview) {
    window.alert("Allow pop-ups for OPOSSUM to open the estimate print preview.");
    return;
  }
  preview.opener = null;
  const doc = preview.document;
  doc.title = "Estimate print preview";
  const style = doc.createElement("style");
  style.textContent = stylesheet;
  doc.head.append(style);
  doc.body.innerHTML = '<main role="status">Loading saved estimate…</main>';
  try {
    const params = new URLSearchParams({ workspaceId, estimateId, revision });
    const response = await fetch(`/api/estimates?${params}`, { credentials: "same-origin", cache: "no-store" });
    if (!response.ok) throw new Error(response.status === 401 ? "Sign in again to print this estimate." :
      "This saved revision could not be loaded. Close this preview and reopen it from Saved Estimates.");
    const data = await response.json();
    const quote: Estimate = data.estimate;
    if (data.workspaceId !== workspaceId || quote?.id !== estimateId || quote.revision !== revision || !Array.isArray(quote.lines)) {
      throw new Error("The saved estimate did not match the selected revision.");
    }
    if (preview.closed) return;
    doc.body.innerHTML = `<nav aria-label="Print settings"><label>Template <select>
      <option value="customer">Customer estimate</option><option value="internal">Internal cost worksheet</option>
      </select></label><button type="button">Print / Save PDF</button></nav><main></main>`;
    const select = doc.querySelector("select")!;
    const page = doc.querySelector("main")!;
    function render() {
      const template = select.value === "internal" ? "internal" : "customer";
      doc.title = `${quote.reference_number}-rev-${revision}-${template}`;
      page.innerHTML = quotePage(quote, template);
    }
    render();
    select.addEventListener("change", render);
    doc.querySelector("button")!.addEventListener("click", () => preview.print());
  } catch (error) {
    if (!preview.closed) doc.body.textContent = error instanceof Error ? error.message : "Unable to prepare this estimate.";
  }
}
