import { MarketError,marketLock,findMarketSeed,associateMarketEstimate } from "@/lib/market/store";
import { parsePlan, type ProductionPlan } from "@/lib/estimates/production";
import { NextRequest, NextResponse } from "next/server";
import { parseEstimateJobDetails, type EstimateJobDetails } from "@/lib/estimates/jobDetails";
import { hasLocalRequestOrigin } from "@/lib/localRequestOrigin";

import { getSessionCookie } from "@/lib/auth/sessionCookies";
import { validateSession } from "@/lib/auth/sessionService";
import {
  getWorkspaceAccess,
  hasWorkspaceRole,
} from "@/lib/authorization/selectedWorkspaceAccess";
import {
  requireTransactionAccess,
  TransactionAccessError,
} from "@/lib/authorization/transactionAccess";
import { withTransaction } from "@/lib/database";
import { db } from "@/lib/db";

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const editableRoles = ["owner", "admin", "manager"] as const;
const categories = ["material", "labor", "equipment", "other"] as const;

const shopProcesses = [
  { name: "Rough milling", unit: "board ft" },
  { name: "Solid-wood cutting", unit: "board ft" },
  { name: "Sheet breakdown", unit: "sheets" },
  { name: "CNC routing", unit: "sq ft" },
  { name: "Joinery and drilling", unit: "joints" },
  { name: "Edge banding", unit: "linear ft" },
  { name: "Sanding", unit: "sq ft" },
  { name: "Finishing", unit: "sq ft" },
  { name: "Glue-up and clamping", unit: "glue-ups" },
  { name: "Assembly", unit: "assemblies" },
  { name: "Hardware installation", unit: "pieces" },
  { name: "Setup and changeover", unit: "setups" },
];

type ShopProcess = { name: string; unit: string };

type LaborSettings = {
  customProcesses: ShopProcess[];
  version: string;
  hourlyRate: string;
  minutes: Record<string, string>;
};

async function currentSettings(workspaceId: string): Promise<LaborSettings> {
  const result = await db.query<LaborSettings>(
    `SELECT version::text AS version, hourly_rate::text AS "hourlyRate", minutes, custom_processes AS "customProcesses"
     FROM public.estimate_labor_profiles p WHERE workspace_id = $1 OR workspace_id IS NULL
     ORDER BY p.version DESC LIMIT 1`, [workspaceId]
  );
  return result.rows[0];
}

type GroupSize = { width: number; length: number; thickness: number };
type EstimateLineInput = {
  group: { parts: EstimateLineInput[]; size: GroupSize | null } | null;
  laborProfileVersion: string | null;
  minutesPerUnit: string | null;
  shopProcess: string | null;
  workQuantity: string | null;
  workUnit: string | null;
  category: (typeof categories)[number];
  description: string;
  sourceInventoryItemId: string | null;
  sourceInventoryName: string | null;
  quantity: number;
  unit: string;
  unitCost: string;
  extendedCost: string;
};

type EstimateInput = {
  production: ProductionPlan;
  jobDetails?: EstimateJobDetails;
  draftId?: string;
  workspaceId: string;
  estimateId?: string;
  expectedRevision?: string;
  projectId: string | null;
  title: string;
  description: string | null;
  status: "draft" | "reviewed";
  overheadPercent: string;
  markupPercent: string;
  lines: EstimateLineInput[];
  totals: {
    directCost: string;
    overheadCost: string;
    totalCost: string;
    estimatedProfit: string;
    estimatedPrice: string;
    estimatedMarginPercent: string;
  };
};

class EstimateConflictError extends Error {}
class EstimateProjectError extends Error {}

function parseDecimal(
  value: unknown,
  maxWholeDigits: number,
  maxDecimalDigits: number,
  label: string,
  allowZero = true
): { text: string; scaled: bigint } {
  const text = typeof value === "number" ? String(value) : value;
  const pattern = new RegExp(
    `^\\d{1,${maxWholeDigits}}(?:\\.\\d{1,${maxDecimalDigits}})?$`
  );

  if (typeof text !== "string" || !pattern.test(text)) {
    throw new Error(`${label} has an invalid format.`);
  }

  const [whole, fraction = ""] = text.split(".");
  const scale = BigInt(10) ** BigInt(maxDecimalDigits);
  const scaled =
    BigInt(whole) * scale +
    BigInt(fraction.padEnd(maxDecimalDigits, "0") || "0");

  if ((!allowZero && scaled <= BigInt(0)) || (allowZero && scaled < BigInt(0))) {
    throw new Error(`${label} must be ${allowZero ? "non-negative" : "greater than zero"}.`);
  }

  return { text: scaledToDecimal(scaled, maxDecimalDigits), scaled };
}

function scaledToDecimal(value: bigint, decimalPlaces: number): string {
  const scale = BigInt(10) ** BigInt(decimalPlaces);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimalPlaces, "0");
  return decimalPlaces === 0 ? whole.toString() : `${whole}.${fraction}`;
}

function centsToDecimal(cents: bigint): string {
  return scaledToDecimal(cents, 2);
}

function normalizedLines(value: unknown, allowGroups = true): EstimateLineInput[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) {
    throw new Error("Add between 1 and 100 estimate line items.");
  }

  return value.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error(`Estimate line ${index + 1} is invalid.`);
    }

    const line = entry as Record<string, unknown>;
    if (!categories.includes(line.category as EstimateLineInput["category"])) {
      throw new Error(`Estimate line ${index + 1} has an invalid category.`);
    }

    const description = typeof line.description === "string" ? line.description.trim() : "";
    const unit = typeof line.unit === "string" ? line.unit.trim() : "";
    if (!description || description.length > 240 || !unit || unit.length > 40) {
      throw new Error(`Estimate line ${index + 1} needs a description and unit.`);
    }

    let group: EstimateLineInput["group"] = null;
    if (line.group != null) {
      const raw = line.group as { parts?: unknown; size?: GroupSize | null };
      if (!allowGroups || !["material", "labor"].includes(String(line.category)) ||
          line.shopProcess != null || line.laborProfileVersion != null || unit !== "group") {
        throw new Error("Invalid estimate group.");
      }
      const parts = normalizedLines(raw.parts, false);
      if (parts.some(part => part.category !== line.category || (part.category === "labor"
          ? part.laborProfileVersion === null : !part.sourceInventoryItemId))) {
        throw new Error("Choose measured processes or catalog materials for every group component.");
      }
      const size = raw.size;
      if (size != null && ![size.width, size.length, size.thickness].every(v => typeof v === "number" && Number.isFinite(v) && v > 0)) {
        throw new Error("Invalid group dimensions.");
      }
      group = { parts, size: size ? { width: size.width, length: size.length, thickness: size.thickness } : null };
    }

    const quantity = parseDecimal(group || line.laborProfileVersion != null ? "1" : line.quantity, 7, 4, `Line ${index + 1} quantity`, false);
    if (quantity.scaled > BigInt(10000000000)) {
      throw new Error(`Estimate line ${index + 1} quantity exceeds the supported range.`);
    }
    const unitCost = parseDecimal(group || line.laborProfileVersion != null ? "0" : line.unitCost, 9, 2, `Line ${index + 1} unit cost`);
    const quantityScale = BigInt(10000);
    const unitCostCents = unitCost.scaled;
    const extendedCents =
      (quantity.scaled * unitCostCents + quantityScale / BigInt(2)) / quantityScale;

    const sourceInventoryItemId =
      line.sourceInventoryItemId === null || line.sourceInventoryItemId === undefined
        ? null
        : String(line.sourceInventoryItemId).trim();
    const sourceInventoryName =
      line.sourceInventoryName === null || line.sourceInventoryName === undefined
        ? null
        : String(line.sourceInventoryName).trim();

    if (
      sourceInventoryItemId !== null && sourceInventoryItemId.length > 100 ||
      sourceInventoryName !== null && sourceInventoryName.length > 200
    ) {
      throw new Error(`Estimate line ${index + 1} inventory snapshot is invalid.`);
    }

    const shopProcess = line.shopProcess ?? null;
    let workQuantity: string | null = null;
    let workUnit: string | null = null;
    if (shopProcess !== null) {
      if (line.category !== "labor" || unit !== "hr" ||
          typeof shopProcess !== "string" || !shopProcess.trim() || shopProcess.length > 80 ||
          (line.laborProfileVersion == null && !shopProcesses.some(process => process.name === shopProcess))) {
        throw new Error(`Line ${index + 1}: choose a valid shop process and price the labor in hours.`);
      }
      workQuantity = parseDecimal(line.workQuantity, 9, 4, `Line ${index + 1} work quantity`, false).text;
      if (typeof line.workUnit !== "string" || !line.workUnit.trim() || line.workUnit.trim().length > 40) {
        throw new Error(`Line ${index + 1}: enter a work unit of up to 40 characters.`);
      }
      workUnit = line.workUnit.trim();
    } else if (line.workQuantity != null || line.workUnit != null) {
      throw new Error(`Line ${index + 1}: choose a shop process for this measurement.`);
    }

    const version = line.laborProfileVersion ?? null;
    if (version !== null && (!shopProcess || typeof version !== "string" || !/^(0|[1-9]\d{0,17})$/.test(version))) {
      throw new Error(`Line ${index + 1}: invalid labor settings version.`);
    }
    return {
      laborProfileVersion: typeof version === "string" ? version : null,
      minutesPerUnit: null,
      group,
      shopProcess: typeof shopProcess === "string" ? shopProcess : null,
      workQuantity,
      workUnit,
      category: line.category as EstimateLineInput["category"],
      description,
      sourceInventoryItemId,
      sourceInventoryName,
      quantity: Number(quantity.text),
      unit,
      unitCost: centsToDecimal(unitCostCents),
      extendedCost: centsToDecimal(extendedCents),
    };
  });
}

function calculateTotals(
  lines: EstimateLineInput[],
  overheadInput: unknown,
  markupInput: unknown
) {
  const overhead = parseDecimal(overheadInput, 4, 2, "Overhead percentage");
  const markup = parseDecimal(markupInput, 4, 2, "Markup percentage");
  if (overhead.scaled > BigInt(100000) || markup.scaled > BigInt(100000)) {
    throw new Error("Overhead and markup percentages cannot exceed 1000%.");
  }

  const directCents = lines.reduce((sum, line) => {
    const [whole, fraction = "00"] = line.extendedCost.split(".");
    return sum + BigInt(whole) * BigInt(100) + BigInt(fraction);
  }, BigInt(0));
  const overheadCents = (directCents * overhead.scaled + BigInt(5000)) / BigInt(10000);
  const totalCostCents = directCents + overheadCents;
  const profitCents = (totalCostCents * markup.scaled + BigInt(5000)) / BigInt(10000);
  const priceCents = totalCostCents + profitCents;
  const marginBasisPoints =
    priceCents === BigInt(0) ? BigInt(0) : (profitCents * BigInt(10000) + priceCents / BigInt(2)) / priceCents;

  return {
    overheadPercent: overhead.text,
    markupPercent: markup.text,
    totals: {
      directCost: centsToDecimal(directCents),
      overheadCost: centsToDecimal(overheadCents),
      totalCost: centsToDecimal(totalCostCents),
      estimatedProfit: centsToDecimal(profitCents),
      estimatedPrice: centsToDecimal(priceCents),
      estimatedMarginPercent: scaledToDecimal(marginBasisPoints, 2),
    },
  };
}

async function authenticate() {
  const token = await getSessionCookie();
  return token ? validateSession(token) : null;
}

function validateWorkspaceId(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

async function parseEstimateInput(input: Record<string, unknown>): Promise<EstimateInput> {
  const workspaceId = input.workspaceId;
  const projectId = input.projectId ?? null;
  const title = typeof input.title === "string" ? input.title.trim() : "";
  const description =
    typeof input.description === "string" ? input.description.trim() : null;
  const status = input.status === "reviewed" ? "reviewed" : input.status === "draft" ? "draft" : null;

  if (!validateWorkspaceId(workspaceId) || (projectId !== null && !validateWorkspaceId(projectId))) {
    throw new Error("Choose a valid workspace and, if linking a project, a valid project ID.");
  }
  if (!title || title.length > 200 || description !== null && description.length > 4000) {
    throw new Error("Estimate title or description is invalid.");
  }
  if (!status) throw new Error("Estimate status is invalid.");

  const lines = normalizedLines(input.lines);
  const calculated = calculateTotals(lines, input.overheadPercent, input.markupPercent);

  return {
    workspaceId,
    projectId,
    title,
    description,
    production: parsePlan(input.production, lines.length, status==="reviewed"),
    jobDetails: parseEstimateJobDetails(input.jobDetails),
    status,
    ...(validateWorkspaceId(input.draftId) ? { draftId: input.draftId } : {}),
    ...calculated,
    lines,
    ...(typeof input.estimateId === "string" ? { estimateId: input.estimateId } : {}),
    ...(typeof input.expectedRevision === "string" ? { expectedRevision: input.expectedRevision } : {}),
  };
}

function sameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  return hasLocalRequestOrigin(request, origin);
}

async function linkEstimateProject(client: import("pg").PoolClient, workspaceId: string, estimateId: string, projectId: string) {
  await client.query(
    `INSERT INTO public.opossum_relationships (workspace_id, source_record_id, target_record_id, relationship_type)
     VALUES ($1, $2, $3, 'estimated_for')`,
    [workspaceId, estimateId, projectId]
  );
}

async function assertProjectActive(
  client: import("pg").PoolClient,
  workspaceId: string,
  projectId: string
) {
  const result = await client.query(
    `
      SELECT p.record_id
      FROM public.projects AS p
      INNER JOIN public.opossum_records AS r
        ON r.workspace_id = p.workspace_id AND r.id = p.record_id
      WHERE p.workspace_id = $1 AND p.record_id = $2
        AND r.module_key = 'projects' AND r.record_type = 'project'
        AND r.lifecycle_status = 'active'
      FOR SHARE OF p, r
    `,
    [workspaceId, projectId]
  );
  if (result.rowCount !== 1) throw new EstimateProjectError("Select an active Project for this estimate.");
}

async function replaceLineItems(
  client: import("pg").PoolClient,
  input: EstimateInput,
  estimateId: string
) {
  await client.query(
    `DELETE FROM public.estimate_line_items WHERE workspace_id = $1 AND estimate_record_id = $2`,
    [input.workspaceId, estimateId]
  );

  for (const [index, line] of input.lines.entries()) {
    await client.query(
      `
        INSERT INTO public.estimate_line_items (
          workspace_id, estimate_record_id, line_number, category,
          description, source_inventory_item_id, source_inventory_name,
          quantity, unit, unit_cost, extended_cost, shop_process, work_quantity, work_unit, labor_profile_version, minutes_per_unit, estimate_group
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17::jsonb)
      `,
      [
        input.workspaceId, estimateId, index + 1, line.category,
        line.description, line.sourceInventoryItemId, line.sourceInventoryName,
        line.quantity, line.unit, line.unitCost, line.extendedCost,
        line.shopProcess, line.workQuantity, line.workUnit, line.laborProfileVersion, line.minutesPerUnit, line.group ? JSON.stringify(line.group) : null,
      ]
    );
  }
}

async function captureRevision(
  client: import("pg").PoolClient,
  workspaceId: string,
  estimateId: string,
  production: ProductionPlan,
  jobDetails?: EstimateJobDetails
) {
  const result = await client.query(
    `INSERT INTO public.estimate_revisions (workspace_id, estimate_record_id, revision, snapshot)
     SELECT s.workspace_id, s.id, s.revision::bigint,
            (to_jsonb(s) - 'workspace_id') || jsonb_build_object('production',$4::jsonb,'jobDetails',coalesce($3::jsonb, (
              SELECT h.snapshot->'jobDetails' FROM public.estimate_revisions h
              WHERE (h.workspace_id,h.estimate_record_id)=(s.workspace_id,s.id)
              ORDER BY h.revision DESC LIMIT 1
            ), '{}'::jsonb))
     FROM public.estimate_snapshot_source s
     WHERE s.workspace_id = $1 AND s.id = $2`,
    [workspaceId, estimateId, jobDetails ? JSON.stringify(jobDetails) : null, JSON.stringify(production)]
  );
  if (result.rowCount !== 1) throw new Error("Estimate revision could not be captured.");
}

export async function GET(request: NextRequest) {
  try {
    const session = await authenticate();
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

    const workspaceId = request.nextUrl.searchParams.get("workspaceId");
    if (!validateWorkspaceId(workspaceId)) {
      return NextResponse.json({ error: "A valid workspace ID is required." }, { status: 400 });
    }

    const access = await getWorkspaceAccess(session.user.id, workspaceId);
    if (!access) return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });

    if (request.nextUrl.searchParams.get("view") === "laborEvents") {
      if (!(await hasWorkspaceRole(session.user.id, workspaceId, editableRoles))) {
        return NextResponse.json({ error: "Labor observation access denied." }, { status: 403 });
      }
      const after = request.nextUrl.searchParams.get("after") ?? "0";
      if (!/^(0|[1-9]\d{0,18})$/.test(after) || BigInt(after) > BigInt("9223372036854775807")) {
        return NextResponse.json({ error: "Invalid event cursor." }, { status: 400 });
      }
      const result = await db.query(
        `SELECT e.cursor::text AS cursor, kind, observed_at AS "observedAt", data
         FROM public.estimate_labor_events e WHERE workspace_id=$1 AND e.cursor > $2::bigint
         ORDER BY e.cursor LIMIT 100`, [workspaceId, after]
      );
      const events = result.rows;
      return NextResponse.json({ workspaceId, schemaVersion: 1, events, nextCursor: events[events.length - 1]?.cursor ?? after },
        { headers: { "Cache-Control": "private, no-store" } });
    }

    if (request.nextUrl.searchParams.get("view") === "laborSettings") {
      return NextResponse.json({ workspaceId, laborSettings: await currentSettings(workspaceId) });
    }

    const estimateId = request.nextUrl.searchParams.get("estimateId");
    const revision = request.nextUrl.searchParams.get("revision");
    if (estimateId !== null || revision !== null) {
      if (!validateWorkspaceId(estimateId) || !revision || !/^[1-9]\d{0,18}$/.test(revision)
          || BigInt(revision) > BigInt("9223372036854775807")) {
        return NextResponse.json({ error: "A valid estimate ID and revision are required." }, { status: 400 });
      }
      const history = await db.query(
        `SELECT h.snapshot FROM public.estimate_revisions h
         JOIN public.opossum_records r ON r.workspace_id = h.workspace_id AND r.id = h.estimate_record_id
         WHERE h.workspace_id = $1 AND h.estimate_record_id = $2 AND h.revision = $3
           AND r.module_key = 'estimate' AND r.record_type = 'estimate' AND r.lifecycle_status = 'active'`,
        [workspaceId, estimateId, revision]
      );
      if (!history.rowCount) return NextResponse.json({ error: "Estimate revision not found." }, { status: 404 });
      return NextResponse.json({ workspaceId, estimate: history.rows[0].snapshot });
    }

    const result = await db.query(
      `
        SELECT
          e.record_id AS id,
          e.reference_number,
          e.project_record_id AS "projectId",
          (SELECT l.opportunity_id FROM public.market_estimate_links l WHERE (l.workspace_id,l.estimate_id)=(e.workspace_id,e.record_id)) AS "marketOpportunityId",
          p.name AS "projectName",
          p.reference_number AS "projectReference",
          e.title,
          e.description,
          (SELECT h.snapshot->'production' FROM public.estimate_revisions h
           WHERE (h.workspace_id,h.estimate_record_id,h.revision)=(e.workspace_id,e.record_id,e.revision)) AS production,
          (SELECT h.snapshot->'jobDetails' FROM public.estimate_revisions h
           WHERE (h.workspace_id,h.estimate_record_id,h.revision)=(e.workspace_id,e.record_id,e.revision)) AS "jobDetails",
          e.status,
          e.overhead_percent::text AS "overheadPercent",
          e.markup_percent::text AS "markupPercent",
          e.direct_cost::text AS "directCost",
          e.overhead_cost::text AS "overheadCost",
          e.total_cost::text AS "totalCost",
          e.estimated_profit::text AS "estimatedProfit",
          e.estimated_price::text AS "estimatedPrice",
          e.estimated_margin_percent::text AS "estimatedMarginPercent",
          e.revision::text AS revision,
          e.created_at AS "createdAt",
          e.updated_at AS "updatedAt",
          COALESCE(
            jsonb_agg(
              jsonb_build_object(
                'id', li.id,
                'category', li.category,
                'description', li.description,
                'sourceInventoryItemId', li.source_inventory_item_id,
                'sourceInventoryName', li.source_inventory_name,
                'quantity', li.quantity::text,
                'unit', li.unit,
                'unitCost', li.unit_cost::text,
                'extendedCost', li.extended_cost::text,
                'shopProcess', li.shop_process,
                'workQuantity', li.work_quantity::text,
                'workUnit', li.work_unit,
                'laborProfileVersion', li.labor_profile_version::text,
                'minutesPerUnit', li.minutes_per_unit::text,
                'group', li.estimate_group
              ) ORDER BY li.line_number
            ) FILTER (WHERE li.id IS NOT NULL),
            '[]'::jsonb
          ) AS lines
        FROM public.estimate_records AS e
        INNER JOIN public.opossum_records AS er
          ON er.workspace_id = e.workspace_id AND er.id = e.record_id
        LEFT JOIN public.projects AS p
          ON p.workspace_id = e.workspace_id AND p.record_id = e.project_record_id
        LEFT JOIN public.estimate_line_items AS li
          ON li.workspace_id = e.workspace_id AND li.estimate_record_id = e.record_id
        WHERE e.workspace_id = $1
          AND er.module_key = 'estimate' AND er.record_type = 'estimate'
          AND er.lifecycle_status = 'active'
        GROUP BY e.record_id, p.name, p.reference_number
        ORDER BY e.updated_at DESC, e.record_id
      `,
      [workspaceId]
    );

    const groups = await db.query(
      "SELECT id, kind, trade, name, parts, dining_size AS \"diningSize\" FROM public.estimate_group_templates WHERE workspace_id=$1 ORDER BY lower(name),id", [workspaceId]);
    const laborSettings = await currentSettings(workspaceId);
    return NextResponse.json({ workspaceId, count: result.rowCount, estimates: result.rows, groups: groups.rows,
      starterProcesses: shopProcesses, shopProcesses: [...shopProcesses, ...laborSettings.customProcesses], laborSettings });
  } catch (error) {
    console.error("Estimates GET error:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ error: "Unable to retrieve estimates." }, { status: 500 });
  }
}

// Recompute measured labor from the persisted settings version the estimator saw.
async function priceMeasuredLabor(client: import("pg").PoolClient, workspaceId: string, lines: EstimateLineInput[]) {
  const versions = [...new Set(lines.flatMap(line => line.laborProfileVersion === null ? [] : [line.laborProfileVersion]))];
  if (versions.length === 0) return;
  const profiles = await client.query<LaborSettings>(
    `SELECT version::text AS version, hourly_rate::text AS "hourlyRate", minutes, custom_processes AS "customProcesses"
     FROM public.estimate_labor_profiles
     WHERE (workspace_id = $1 OR workspace_id IS NULL) AND version = ANY($2::bigint[])`,
    [workspaceId, versions]
  );
  for (const line of lines) {
    if (line.laborProfileVersion === null) continue;
    const profile = profiles.rows.find(row => row.version === line.laborProfileVersion);
    const process = profile && [...shopProcesses, ...profile.customProcesses].find(option => option.name === line.shopProcess);
    if (!profile || !process || line.workUnit !== process.unit) {
      throw new LaborInputError("Choose a shop process with its configured measurement unit.");
    }
    const minutes = profile.minutes[process.name];
    const measured = parseDecimal(line.workQuantity, 9, 4, "Measured work", false).scaled;
    const time = parseDecimal(minutes, 5, 4, "Minutes per unit", false);
    const rounded = (measured * time.scaled + BigInt(300000)) / BigInt(600000);
    const hours = rounded > BigInt(0) ? rounded : BigInt(1);
    if (hours > BigInt(10000000000)) throw new LaborInputError("Calculated labor exceeds one million hours.");
    const rate = parseDecimal(profile.hourlyRate, 7, 2, "Shop rate", false);
    line.minutesPerUnit = time.text;
    line.unitCost = rate.text;
    line.quantity = Number(scaledToDecimal(hours, 4));
    line.extendedCost = centsToDecimal((hours * rate.scaled + BigInt(5000)) / BigInt(10000));
  }

}

async function priceEstimateLines(client: import("pg").PoolClient, workspaceId: string, lines: EstimateLineInput[]) {
  await priceMeasuredLabor(client, workspaceId, lines.flatMap(line => line.group?.parts ?? [line]));
  for (const line of lines) {
    if (!line.group) continue;
    const cents = line.group.parts.reduce((sum, part) => sum + BigInt(part.extendedCost.replace(".", "")), BigInt(0));
    if (cents > BigInt("99999999999")) throw new LaborInputError("Group cost exceeds the supported range.");
    line.unitCost = line.extendedCost = centsToDecimal(cents);
  }
}

function observedLines(lines: EstimateLineInput[]) {
  return lines.flatMap(line => line.group?.parts ?? [line]).filter(line => line.category === "labor").map(line => ({
    process: line.shopProcess, measuredQuantity: line.workQuantity, measuredUnit: line.workUnit,
    estimatedHours: line.unit === "hr" ? line.quantity : null, billingQuantity: line.quantity,
    billingUnit: line.unit, hourlyRate: line.unit === "hr" ? line.unitCost : null,
    laborCost: line.extendedCost, minutesPerUnit: line.minutesPerUnit, settingsVersion: line.laborProfileVersion,
  }));
}

async function emitLaborEvent(client: import("pg").PoolClient, workspaceId: string, kind: string, data: object) {
  await client.query("SELECT public.append_estimate_labor_event($1,$2,$3::jsonb)",
    [workspaceId, kind, JSON.stringify({ basis: "estimate", ...data })]);
}

class LaborInputError extends Error {}

export async function PUT(request: NextRequest) {
  try {
    if (!sameOrigin(request)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return NextResponse.json({ error: "JSON required." }, { status: 415 });
    }
    const session = await authenticate();
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    const data = await request.json().catch(() => null);
    const view = request.nextUrl.searchParams.get("view");
    if (view === "groups" || view === "priceGroup") {
      if (!data || !validateWorkspaceId(data.workspaceId)) throw new LaborInputError("Choose a workspace.");
      const result = await withTransaction(async client => {
        await requireTransactionAccess(client, { workspaceId: data.workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: editableRoles });
        if (view === "priceGroup") {
          let lines: EstimateLineInput[];
          try { lines = normalizedLines([data.line]); }
          catch (error) { throw new LaborInputError(error instanceof Error ? error.message : "Invalid group."); }
          if (!lines[0].group) throw new LaborInputError("Choose a group.");
          await priceEstimateLines(client, data.workspaceId, lines);
          const line = lines[0];
          if (data.rememberDining === true) {
            const group = line.group;
            const size = group?.size;
            if (!group || !size || line.category !== "material" || group.parts.length !== 3 ||
                size.width < 36 || size.width > 42 || size.length < 72 || size.length > 76 ||
                size.thickness < 1.5 || size.thickness > 1.75 || group.parts[0].unit !== "board ft") {
              throw new LaborInputError("Choose dining-top dimensions and three material components.");
            }
            const parts = group.parts.map(p => ({ ref:p.sourceInventoryItemId, label:p.description, unit:p.unit, qty:String(p.quantity) }));
            const saved = await client.query(
              `INSERT INTO public.estimate_group_templates (workspace_id,kind,trade,name,parts,dining_size,created_by)
               VALUES ($1,'material','woodworking',$2,$3::jsonb,$4::jsonb,$5) ON CONFLICT DO NOTHING
               RETURNING id,kind,trade,name,parts,dining_size AS "diningSize"`,
              [data.workspaceId,line.description,JSON.stringify(parts),JSON.stringify(size),session.user.id]);
            if (!saved.rowCount) throw new EstimateConflictError("Dining-top defaults or a group of this name already exist. Uncheck the defaults option to add this line.");
            return { line, template:saved.rows[0] };
          }
          return { line };
        }
        const name = typeof data.name === "string" ? data.name.trim() : "";
        if (!["woodworking", "metalwork"].includes(data.trade) || !["material", "labor"].includes(data.kind) || !name || name.length > 200 ||
            !Array.isArray(data.parts) || data.parts.length < 1 || data.parts.length > 100) throw new LaborInputError("Enter a name and 1–100 components.");
        const parts = data.parts.map((part: { ref?: unknown; label?: unknown; unit?: unknown; qty?: unknown } | null) => {
          if (!part || typeof part.ref !== "string" || !part.ref.trim() || part.ref.length > 100 ||
              typeof part.label !== "string" || !part.label.trim() || part.label.length > 240 ||
              typeof part.unit !== "string" || !part.unit.trim() || part.unit.length > 40) throw new LaborInputError("Choose each component.");
          let qty: string;
          try { qty = parseDecimal(part.qty, 7, 4, "Component quantity", false).text; }
          catch { throw new LaborInputError("Enter a positive component quantity with up to four decimal places."); }
          if (Number(qty) > 1000000) throw new LaborInputError("Component quantity exceeds one million.");
          return { ref: part.ref, label: part.label.trim(), unit: part.unit.trim(), qty };
        });
        if (data.kind === "labor") {
          const profile = await client.query<LaborSettings>(
            `SELECT custom_processes AS "customProcesses" FROM public.estimate_labor_profiles p
             WHERE workspace_id=$1 OR workspace_id IS NULL ORDER BY p.version DESC LIMIT 1`, [data.workspaceId]);
          const processes = [...shopProcesses, ...profile.rows[0].customProcesses];
          if (parts.some((p: {ref: string; unit: string}) => !processes.some(o => o.name === p.ref && o.unit === p.unit))) {
            throw new LaborInputError("Choose a labor process and its configured unit.");
          }
        }
        const saved = await client.query(
          `INSERT INTO public.estimate_group_templates (workspace_id,kind,name,parts,created_by,trade)
           VALUES ($1,$2,$3,$4::jsonb,$5,$6) ON CONFLICT DO NOTHING RETURNING id,kind,trade,name,parts`,
          [data.workspaceId, data.kind, name, JSON.stringify(parts), session.user.id, data.trade]);
        if (!saved.rowCount) throw new EstimateConflictError("A group with that name already exists.");
        return { template: saved.rows[0] };
      });
      return NextResponse.json({ workspaceId: data.workspaceId, ...result });
    }
    if (request.nextUrl.searchParams.get("view") === "laborPreview") {
      if (!data || !validateWorkspaceId(data.workspaceId) || !validateWorkspaceId(data.draftId) ||
          !Number.isSafeInteger(data.sequence) || data.sequence < 1 || !Array.isArray(data.lines) || data.lines.length > 100) {
        throw new LaborInputError("Invalid labor preview.");
      }
      await withTransaction(async client => {
        await requireTransactionAccess(client, { workspaceId: data.workspaceId, userId: session.user.id,
          sessionId: session.id, allowedRoles: editableRoles });
        let lines: EstimateLineInput[];
        try {
          lines = data.lines.length ? normalizedLines(data.lines) : [];
          if (lines.some(line => line.category !== "labor" || (!line.group && line.laborProfileVersion === null))) throw new Error("Measured processes are required.");
        } catch (error) {
          throw new LaborInputError(error instanceof Error ? error.message : "Invalid preview.");
        }
        await priceEstimateLines(client, data.workspaceId, lines);
        await emitLaborEvent(client, data.workspaceId, "draft.measured", {
          draftId: data.draftId, sequence: data.sequence, lines: observedLines(lines),
        });
      });
      return NextResponse.json({ observed: true });
    }
    if (!data || !validateWorkspaceId(data.workspaceId) || typeof data.version !== "string" ||
        !/^(0|[1-9]\d{0,17})$/.test(data.version)) {
      return NextResponse.json({ error: "Invalid workspace or settings version." }, { status: 400 });
    }
    const settings = await withTransaction(async client => {
      await requireTransactionAccess(client, {
        workspaceId: data.workspaceId, userId: session.user.id, sessionId: session.id, allowedRoles: editableRoles,
      });
      const latest = await client.query<LaborSettings>(
        `SELECT version::text AS version, minutes, custom_processes AS "customProcesses"
         FROM public.estimate_labor_profiles p WHERE workspace_id=$1 OR workspace_id IS NULL
         ORDER BY p.version DESC LIMIT 1`, [data.workspaceId]
      );
      const previous = latest.rows[0];
      if (data.version !== previous.version) throw new EstimateConflictError("Settings changed. Reopen Labor Settings and try again.");
      const customProcesses = [...previous.customProcesses];
      const minutes: Record<string, string> = Object.create(null);
      let hourlyRate: string;
      try {
        hourlyRate = parseDecimal(data.hourlyRate, 7, 2, "Hourly shop rate", false).text;
        for (const process of [...shopProcesses, ...customProcesses]) {
          minutes[process.name] = parseDecimal(data.minutes?.[process.name] ?? previous.minutes[process.name], 5, 4, process.name, false).text;
        }
        if (data.newProcess != null) {
          const addition = data.newProcess;
          const name = typeof addition.name === "string" ? addition.name.trim() : "";
          const unit = typeof addition.unit === "string" ? addition.unit.trim() : "";
          if (!name || name.length > 80 || !unit || unit.length > 40) {
            throw new Error("Enter a process name (up to 80 characters) and unit (up to 40 characters).");
          }
          if ([...shopProcesses, ...customProcesses].some(process => process.name.toLowerCase() === name.toLowerCase())) {
            throw new Error("A labor process with this name already exists.");
          }
          minutes[name] = parseDecimal(addition.minutes, 5, 4, "Minutes per unit", false).text;
          customProcesses.push({ name, unit });
        }
      } catch (error) {
        throw new LaborInputError(error instanceof Error ? error.message : "Invalid labor settings.");
      }
      const saved = await client.query(
        `INSERT INTO public.estimate_labor_settings (workspace_id, version, hourly_rate, minutes, changed_by, custom_processes)
         SELECT $1, $2::bigint + 1, $3, $4, $5, $6::jsonb
         WHERE $2::bigint = (SELECT COALESCE(max(version),0) FROM public.estimate_labor_settings WHERE workspace_id=$1)
         ON CONFLICT (workspace_id,version) DO NOTHING RETURNING version::text`,
        [data.workspaceId, data.version, hourlyRate, JSON.stringify(minutes), session.user.id, JSON.stringify(customProcesses)]
      );
      if (!saved.rowCount) throw new EstimateConflictError("Settings changed in another session. Close and reopen Labor Settings to reload.");
      const profile = { version: saved.rows[0].version, hourlyRate, minutes, customProcesses };
      await emitLaborEvent(client, data.workspaceId, "settings.changed", profile);
      return profile;
    });
    return NextResponse.json({ workspaceId: data.workspaceId, laborSettings: settings });
  } catch (error) {
    if (error instanceof TransactionAccessError || error instanceof LaborInputError || error instanceof EstimateConflictError) {
      const status = error instanceof TransactionAccessError ? error.status : error instanceof LaborInputError ? 400 : 409;
      return NextResponse.json({ error: error.message }, { status });
    }
    console.error("Labor settings save failed:", error instanceof Error ? error.message : "Unknown");
    return NextResponse.json({ error: "Unable to save labor settings." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return saveEstimate(request, false);
}

export async function PATCH(request: NextRequest) {
  return saveEstimate(request, true);
}

async function saveEstimate(request: NextRequest, updating: boolean) {
  try {
    if (!sameOrigin(request)) {
      return NextResponse.json({ error: "Request origin is not permitted." }, { status: 403 });
    }
    if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return NextResponse.json({ error: "Content-Type must be application/json." }, { status: 415 });
    }

    const session = await authenticate();
    if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

    let raw: unknown;
    try {
      raw = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON request." }, { status: 400 });
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return NextResponse.json({ error: "Invalid estimate data." }, { status: 400 });
    }

    let input: EstimateInput;
    try {
      input = await parseEstimateInput(raw as Record<string, unknown>);
    } catch (error) {
      return NextResponse.json(
        { error: error instanceof Error ? error.message : "Estimate data is invalid." },
        { status: 400 }
      );
    }
    const access = await getWorkspaceAccess(session.user.id, input.workspaceId);
    if (!access) return NextResponse.json({ error: "Workspace access denied." }, { status: 403 });
    if (!(await hasWorkspaceRole(session.user.id, input.workspaceId, editableRoles))) {
      return NextResponse.json({ error: "Insufficient permissions to modify estimates." }, { status: 403 });
    }

    if (updating && (!validateWorkspaceId(input.estimateId) || !input.expectedRevision || !/^\d+$/.test(input.expectedRevision))) {
      return NextResponse.json({ error: "A valid estimate ID and revision are required." }, { status: 400 });
    }

    const marketId = (raw as Record<string,unknown>).marketOpportunityId;
    if(marketId!==undefined && (updating || !validateWorkspaceId(marketId) || input.projectId!==null))
      return NextResponse.json({error:"A Market opportunity can only be linked to a new standalone estimate."},{status:400});
    const estimate = await withTransaction(async (client) => {
      await requireTransactionAccess(client, {
        workspaceId: input.workspaceId,
        userId: session.user.id,
        sessionId: session.id,
        allowedRoles: editableRoles,
      });
      if (typeof marketId==="string"){
        await marketLock(client,input.workspaceId);
        const seed=await findMarketSeed(client,input.workspaceId,marketId);
        if(!seed)throw new MarketError(409,"Market opportunity is unavailable or already has an estimate. Return to Market.");
        input.jobDetails={projectTitle:seed.title,customerName:seed.customerName,customerAddress:seed.customerAddress};
      }
      if (input.projectId !== null) await assertProjectActive(client, input.workspaceId, input.projectId);
      await priceEstimateLines(client, input.workspaceId, input.lines);
      input.totals = calculateTotals(input.lines, input.overheadPercent, input.markupPercent).totals;

      if (updating) {
        const locked = await client.query<{
          revision: string;
          title: string;
          status: string;
          project_record_id: string | null;
          estimated_price: string;
        }>(
          `
            SELECT e.revision::text AS revision, e.title, e.status,
                   e.project_record_id, e.estimated_price::text AS estimated_price
            FROM public.estimate_records AS e
            INNER JOIN public.opossum_records AS r
              ON r.workspace_id = e.workspace_id AND r.id = e.record_id
            WHERE e.workspace_id = $1 AND e.record_id = $2
              AND r.module_key = 'estimate' AND r.record_type = 'estimate'
              AND r.lifecycle_status = 'active'
            FOR UPDATE OF e, r
          `,
          [input.workspaceId, input.estimateId]
        );
        if (locked.rowCount !== 1) throw new EstimateConflictError("This estimate is no longer available.");
        if (locked.rows[0].revision !== input.expectedRevision) {
          throw new EstimateConflictError("This estimate changed in another session. Reload it before saving.");
        }

        if (!("production" in raw)) {
          const prior = await client.query(
            `SELECT 1 FROM public.estimate_revisions WHERE workspace_id=$1 AND estimate_record_id=$2
               AND revision=$3 AND snapshot ? 'production'
               AND snapshot#>'{production,parts}' IS DISTINCT FROM $4::jsonb`,
            [input.workspaceId,input.estimateId,input.expectedRevision,JSON.stringify(input.production.parts)]
          );
          if (prior.rowCount) throw new EstimateConflictError("Refresh Estimates before editing this component plan.");
        }
        const previous = locked.rows[0];
        if (!("projectId" in raw)) {
          input.projectId = previous.project_record_id;
          if (input.projectId !== null) await assertProjectActive(client, input.workspaceId, input.projectId);
        }
        const marketLink = await client.query(`
          SELECT h.snapshot->'jobDetails' AS details
          FROM public.market_estimate_links l
          JOIN public.estimate_revisions h ON (h.workspace_id,h.estimate_record_id)=(l.workspace_id,l.estimate_id)
          WHERE l.workspace_id=$1 AND l.estimate_id=$2 AND h.revision=$3`,
          [input.workspaceId,input.estimateId,input.expectedRevision]);
        if(marketLink.rowCount){
          if(input.projectId!==previous.project_record_id)throw new MarketError(409,"Use the estimate award workflow to assign a Market opportunity to a project.");
          input.jobDetails=parseEstimateJobDetails(marketLink.rows[0].details);
        }
        await client.query(
          `
            UPDATE public.estimate_records SET
              project_record_id = $3, title = $4, description = $5, status = $6,
              overhead_percent = $7, markup_percent = $8,
              direct_cost = $9, overhead_cost = $10, total_cost = $11,
              estimated_profit = $12, estimated_price = $13,
              estimated_margin_percent = $14,
              revision = revision + 1, updated_at = clock_timestamp()
            WHERE workspace_id = $1 AND record_id = $2
          `,
          [
            input.workspaceId, input.estimateId, input.projectId, input.title,
            input.description, input.status, input.overheadPercent, input.markupPercent,
            input.totals.directCost, input.totals.overheadCost, input.totals.totalCost,
            input.totals.estimatedProfit, input.totals.estimatedPrice,
            input.totals.estimatedMarginPercent,
          ]
        );
        if (previous.project_record_id !== input.projectId) {
          await client.query(
            `DELETE FROM public.opossum_relationships WHERE workspace_id = $1 AND source_record_id = $2 AND relationship_type = 'estimated_for'`,
            [input.workspaceId, input.estimateId]
          );
          if (input.projectId !== null) {
            await linkEstimateProject(client, input.workspaceId, input.estimateId!, input.projectId);
          }
        }
        await replaceLineItems(client, input, input.estimateId!);
        await captureRevision(client, input.workspaceId, input.estimateId!, input.production, input.jobDetails);
        await client.query(
          `
            UPDATE public.opossum_records SET updated_at = clock_timestamp()
            WHERE workspace_id = $1 AND id = $2
          `,
          [input.workspaceId, input.estimateId]
        );
        await client.query(
          `
            INSERT INTO public.opossum_audit_log (
              workspace_id, actor_user_id, record_id, module_key, action, previous_data, new_data
            ) VALUES ($1, $2, $3, 'estimate', 'estimate.updated', $4::jsonb, $5::jsonb)
          `,
          [
            input.workspaceId, session.user.id, input.estimateId,
            JSON.stringify({ ...previous, revision: input.expectedRevision }),
            JSON.stringify({ title: input.title, status: input.status, projectId: input.projectId, estimatedPrice: input.totals.estimatedPrice }),
          ]
        );
        const revision = String(BigInt(input.expectedRevision!) + BigInt(1));
        await emitLaborEvent(client, input.workspaceId, "estimate.saved", {
          draftId: input.draftId, estimateId: input.estimateId, revision, projectId: input.projectId, lines: observedLines(input.lines),
        });
        return { id: input.estimateId, revision };
      }

      const core = await client.query<{ id: string }>(
        `
          INSERT INTO public.opossum_records (workspace_id, module_key, record_type, created_by)
          VALUES ($1, 'estimate', 'estimate', $2)
          RETURNING id
        `,
        [input.workspaceId, session.user.id]
      );
      const estimateId = core.rows[0].id;
      const reference = await client.query<{ reference_number: string }>(
        `SELECT 'EST-' || lpad(digits, greatest(5, length(digits)), '0') AS reference_number
         FROM (SELECT nextval('public.opossum_estimate_reference_seq')::text AS digits) AS sequence_value`
      );
      await client.query(
        `
          INSERT INTO public.estimate_records (
            record_id, workspace_id, reference_number, project_record_id,
            title, description, status, overhead_percent, markup_percent,
            direct_cost, overhead_cost, total_cost, estimated_profit,
            estimated_price, estimated_margin_percent, created_by
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9,
            $10, $11, $12, $13, $14, $15, $16
          )
        `,
        [
          estimateId, input.workspaceId, reference.rows[0].reference_number,
          input.projectId, input.title, input.description, input.status,
          input.overheadPercent, input.markupPercent, input.totals.directCost,
          input.totals.overheadCost, input.totals.totalCost,
          input.totals.estimatedProfit, input.totals.estimatedPrice,
          input.totals.estimatedMarginPercent, session.user.id,
        ]
      );
      if (input.projectId !== null) {
        await linkEstimateProject(client, input.workspaceId, estimateId, input.projectId);
      }
      await replaceLineItems(client, input, estimateId);
      await captureRevision(client, input.workspaceId, estimateId, input.production, input.jobDetails);
      if(typeof marketId==="string")await associateMarketEstimate(client,input.workspaceId,session.user.id,marketId,estimateId);
      await client.query(
        `
          INSERT INTO public.opossum_audit_log (
            workspace_id, actor_user_id, record_id, module_key, action, new_data
          ) VALUES ($1, $2, $3, 'estimate', 'estimate.created', $4::jsonb)
        `,
        [
          input.workspaceId, session.user.id, estimateId,
          JSON.stringify({ referenceNumber: reference.rows[0].reference_number, projectId: input.projectId, title: input.title, status: input.status, totals: input.totals }),
        ]
      );
      await emitLaborEvent(client, input.workspaceId, "estimate.saved", {
        draftId: input.draftId, estimateId, revision: "1", projectId: input.projectId, lines: observedLines(input.lines),
      });
      return { id: estimateId, revision: "1" };
    });

    return NextResponse.json({ message: "Estimate saved.", estimate }, { status: updating ? 200 : 201 });
  } catch (error) {
    if (error instanceof TransactionAccessError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    if (error instanceof EstimateConflictError) {
      return NextResponse.json({ error: error.message, code: "estimate_conflict" }, { status: 409 });
    }
    if (error instanceof EstimateProjectError) {
      return NextResponse.json({ error: error.message, code: "estimate_project_unavailable" }, { status: 409 });
    }
    if (error instanceof LaborInputError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error instanceof MarketError) return NextResponse.json({error:error.message},{status:error.status});
    console.error("Estimates save error:", error instanceof Error ? error.message : "Unknown error");
    return NextResponse.json({ error: "Unable to save this estimate." }, { status: 500 });
  }
}
