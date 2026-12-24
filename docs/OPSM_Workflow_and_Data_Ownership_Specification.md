# OPSM — Workflow and Data Ownership Specification

**Version:** 1.1, accepted architecture with material workflow revision  
**Date:** December 23, 2026  
**Prepared for:** Brandon Forsha and Dana Holloway, Fibonatree  
**Product:** OPSM (Optimized Processes & Smart Management)  
**Status:** Architecture direction accepted; implementation details and release gates remain subject to verification. No migration or deployment is authorized by this document.

## 1. Architecture decision and scope

OPSM will organize the business around the lifecycle of a job. Users should be able to enter information once, see the next required action, and follow a job from customer inquiry to closeout without re-entering commercial, technical, material or financial information. The specialist modules remain available for users who manage work across many jobs.

The **Project Workspace** is the primary coordination surface after award. Market and Estimates coordinate pre-award work. CORE shows business-wide priorities. Engineering, Supply Chain, Maker, People, Finance and Knowledge remain authoritative for their own records; the Project Workspace displays and links those records rather than maintaining undocumented copies.

**Design commitments**

- Enter once, reuse by reference. Copy values only when a legally or operationally meaningful snapshot, document or draft requires them. Never synchronize a snapshot back into its source.
- Use stable, workspace-qualified identities and explicit links; names and reference numbers are for display, not identity matching.
- Preserve approved estimate revisions, releases, purchase and stock movements, time records, financial postings, change histories and closeout evidence.
- Automate calculations, derived readiness, draft creation and notifications. Require human confirmation for decisions that commit scope, money, stock, schedules, production or completion.
- Use existing workflows and safeguards first; add new objects only when an existing object cannot represent the required meaning.
- Allow staged revisions, parallel work, exceptions and independent fulfillment packages. Do not require a completed project to be recreated because a drawing or estimate changes.

This specification covers custom projects, including furniture and architectural millwork, starting with a single evolving estimate per Market opportunity. Additional operational models, such as retail inventory manufacture, service orders, split awards and multi-currency accounting, require their own design approval. They must not be forced into the first pilot workflow.

### Current implementation versus target

The review is based on the available OPSM source snapshot, including the prepared Knowledge Phase A update through migration 076. It is not a fresh inspection of Brandon's running Windows application or database. Existing means a code path or schema was observed, not that the feature has passed this new end-to-end pilot. Partial means some of the required behavior exists. Proposed means a new design, not a deployed feature. The current server installation and migration state must be verified before changes.

| Area | Reviewed baseline | Target |
| --- | --- | --- |
| CORE / workspace | Active workspace selection, dashboard metrics and operations. | Job readiness, blockers, approvals, work queues and recent events from authoritative sources. |
| Market / Estimates | CRM, one immutable opportunity–estimate link, quote revisions, award link; seed title, customer name and address. | Structured inquiry and scope, linked contact and site, quote assumptions, requested date and approval evidence. |
| Projects | Award can create or select a project; checklists, milestones, tasks, linked Knowledge and lifecycle. Files and Activity tabs are placeholders. | Unified job workspace, derived readiness, controlled transitions, real linked documents and event timeline. |
| Engineering | Live design queue, routing editor, local metadata CSV export. | Controlled drawings, revisions, specifications, approved BOM, release package and CAD adapters. |
| Supply Chain | Combined navigation; shared estimate catalog and live stock, separate private browser bench stock; existing suppliers, matches, reservations, purchase drafts, receipts and issues/returns. | One shared material identity; register estimate-only items on award, remove browser bench stock, and generate shortage-only PO drafts from the released BOM at procurement. |
| Maker / People | Component plans, operation progress, assignment routes, labor punches, reviewed process time and project labor cost. | Versioned execution instructions, capacity-aware assignments, QA, rework and delivery with source links. |
| Finance | Finance page is an illustrative client-side prototype; production closeout has actual-cost and profit logic. | Persisted job costing, billing drafts, invoice and payment reconciliation; later accounting integration. |
| Knowledge / AI | Closeout snapshots, migration 075 links production closeout to library; prepared 076 adds intelligence and improvement review. AI context API exists. | Reliable learning loop using reviewed actuals, approved procedures and suggestions; scoped AI assistance, not autonomous commitments. |

## 2. Lifecycle and state model

The following is the intended business sequence, not a new list of database enum values. Each stage relies on records and approval evidence owned by the responsible module. People, Finance and Knowledge participate throughout as needed.

| Business phase | Entry condition | Exit gate and next action |
| --- | --- | --- |
| 1. Inquiry and qualification | Verified workspace; customer or prospect request. | Customer linked; scope, contact, requested date and unknowns captured. Create/open estimate. |
| 2. Estimate and proposal | Qualified opportunity or authorized standalone quote. | Saved revision with priced scope, assumptions and exclusions; record submitted proposal and customer decision. |
| 3. Award and planning | Customer accepts one exact estimate revision. | Create/link one project; confirm scope, budget and owner; register award materials in live inventory without creating stock. |
| 4. Engineering | Scope handoff accepted; design tasks assigned. | Drawings, finish/hardware choices, BOM and routing approved at exact versions. |
| 5. Material readiness | Approved material requirements available. | Approved BOM linked by material ID; calculate shortages, generate draft POs, confirm reservations/purchases and verify receipts or authorized exception. |
| 6. Production | Authorized release and material/operation gate passed. | Work instructions executed, time captured, QA/rework resolved; material use reconciled. |
| 7. Delivery and installation | Accepted output, packing and delivery plan. | Receipt/installation evidence, punch list and exceptions recorded; customer handover. |
| 8. Financial reconciliation | Earned work/costs, billing milestones and delivery evidence available. | Costs reviewed, contractual value reconciled, billing obligations and outstanding balances explicitly handled. |
| 9. Job closeout and learning | Completion conditions satisfied or authorized exception documented. | Immutable final job snapshot, linked Knowledge, lessons reviewed, improvement proposals tracked. |

**State is multi-dimensional.** A project's stable identity remains unchanged. The existing `workflow_stage` values (planning, design, execution, review, completed), `status`, `board_release` and record lifecycle are not interchangeable. Planning/design/purchasing/review currently drive preproduction; Maker progress and closeout are separate. The target adds derived stage readiness from domain evidence; it must not introduce a second editable status that competes with existing state.

- Operational status: planned, active/in progress, on hold, completed or cancelled (map existing values explicitly).
- Readiness by area: not started, ready, in progress, blocked, awaiting approval, complete, or not applicable. Each label has source record, evaluated version, reason and next action; unknown is distinct from complete.
- Record lifecycle: active, archived, restored through a guarded transition, or permanently deleted only when eligible. Lifecycle is not job progress.
- Commercial status: lead/proposal, accepted or lost based on its own approved records; an awarded job can be on hold without being lost.
- Technical and financial state: independently show revision/release, billing/payment and reconciliation. Production complete is not automatically delivery complete or financially closed.

For the initial integrated pilot, maintain one sequential job release consistent with current strict procurement gates. Support parallel planning, preliminary sourcing and deposit billing when authorized, but do not start fabrication from unapproved instructions. Partial release by component/package is a later, explicit extension; each package will require its own release evidence and readiness state.

## 3. Canonical record ownership

The owner is the module whose validated server operation is allowed to create, revise or approve the record. Other modules may display it, request a change or use a versioned snapshot, but may not make an independent competing record for the same fact.

| Authoritative owner | Record and key fields | Reuse / integrity rule |
| --- | --- | --- |
| CORE | Workspace ID; members, user identity, role, selected workspace, time zone and workspace settings. | All records scoped to workspace. Access checked in server operations, not merely navigation. |
| Market | Customer ID, legal/display name, contacts, phone/email, current addresses; opportunity ID, title, source, scope, quantities, requested date, probability, follow-ups. | Current customer details referenced in all modules; quote and invoice address/name frozen when issued. Customer merge must be explicit and preserve history. |
| Estimates | Estimate ID; revision ID; commercial scope, components and quantities, material and labor inputs, rates, assumptions, exclusions, overhead, markup, quoted price, currency and validity. | Award references exact revision and canonical material IDs. Estimate quantities are preliminary until engineering release. Historical rates remain reproducible. |
| Projects | Project ID, permanent project reference, customer/opportunity relationship, job name, agreed commitments, owner, target dates, milestones, dependencies, exceptions, change-order identity. | Central job coordination. Commercial value derived from awarded revision(s) plus approved changes; other modules use project ID. |
| Engineering | Technical document ID, revision, specification, approved BOM line ID; component identity, dimensions/units, finish/hardware, drawing file reference, author/approver, release package and version. | ERP links to controlled native files and released metadata. CAD geometry remains in CAD. Approved quantities differ from quoted quantities and require review. |
| Supply Chain | Canonical material ID/SKU, specification, base unit, inventory registration and location; material profile, supplier/quote, PO and line, reservation, receipt, movement, issue/return and landed cost. | One catalog and live-stock ledger. Register award materials at zero on hand if new; existing stock unchanged. Prices freeze at commitment. Never invent or overwrite posted movements. |
| Maker | Work instruction/work order ID, component and operation, routing revision, release reference, progress, QA outcome, rework and material-use references. | Execute released instructions; status based on recorded operations and verified completion, not an editable estimate. |
| People | Worker/member identity, skill/capability, availability, assignment, shift, process time, reviewer, internal cost-rate version. | Actual time from reviewed entries. Estimate selling labor rate and internal labor cost rate are separate. Protect wage/rate detail. |
| Finance | Approved job cost entries, invoice line, credit, billing schedule, payment allocation, external accounting reference and reconciliation state (proposed). | Financial entry links its business source. Invoice and cash are different facts; no double posting from duplicate events. |
| Projects / Maker | Delivery schedule and handover responsibility (Projects); packing/QA and installation work evidence (Maker). | Proposed delivery record linked to package/project. Finance references acceptance and billing terms. |
| Knowledge | Procedures, reference records, immutable historical closeout snapshots, lesson review and improvement decisions. | Learn from confirmed evidence; no silent modification to earlier actuals, drawings, rates or approved procedures. |
| CORE / AI Command | Derived insights, next-action explanations, approved tool invocation logs, draft suggestions. | No independent source of commercial values, inventory or cost. AI is not an approving authority. |

### Shared identity and reference rules

All associations must include workspace_id and the owning record ID; use composite foreign keys where possible. A project reference like PRJ-… is permanent and human-readable, not the primary link key. Preserve Market opportunity ID and estimate award identity from commercial intake through closeout. Material keys require a canonical workspace material ID linked to one live inventory identity and compatible unit; drawings, components and operations require stable identities across revisions. Link by IDs, never by a name match alone. Do not reuse deleted IDs or reference numbers.

**Existing relationships.** The reviewed schema already has a common `opossum_records` registry, `market_estimate_links`, `estimate_awards`, project/task/milestone relationships and workspace-qualified keys. The award can link to an existing project. The target customer/project relation must handle historical standalone estimates and projects without Market records; do not fabricate a customer or overwrite addresses to satisfy a new required field. Backfill only unambiguous links and queue ambiguous records for review.

## 4. Field-level handoff specification

Each transition below is a contract for the future implementation. Requirements identified as proposed must be added through reviewed, forward-only migrations or operations, not by editing already-applied migrations. The first column identifies the business action. The named event labels are proposed semantic identifiers, not a claim that an event bus exists.

### T01–T03: Market to planning

| Transition and trigger | Source fields and generated records | Gate, repeat and revision behavior |
| --- | --- | --- |
| T01 — Inquiry recorded / qualified | Market customer/contact ID, project request, quantities, dimensions/units if known, finish, site, requested date, attachments, unresolved questions. Create/link customer, opportunity and follow-up; no project yet. | Sales user reviews duplicates and qualifies. Existing CRM has customer/contact/opportunity/activity; structured scope and attachments are proposed. Repeat same intake key returns the same opportunity; new inquiry is intentional. |
| T02 — Create estimate from opportunity | Market opportunity/customer IDs and current scope version; seed job title, customer name/address (existing) plus scope lines, requested date, contacts and attachment references (proposed). Estimates owns draft quote and costing inputs; link immutable opportunity–estimate association. | Estimator selects existing catalog materials or creates a canonical priced material once; reviews units, quantities and missing data. No reservation or PO at estimate. Existing code allows one standalone estimate link per opportunity; revisit same estimate rather than create another, including concurrent requests. Revisions preserve quote history. |
| T03 — Record customer acceptance / award | Exact estimate ID/revision, quoted scope, amount, assumptions and client acceptance reference; create or link Project ID, permanent reference, project name/description, contractual value, planning checklist and retained award relation. Link contact/site, agreed dates and acceptance evidence; automatically reuse or register each awarded material in live inventory. New registration has zero on hand. | Explicit authorized confirmation. Existing award is immutable and can create/link one project; Market Won is derived from award. Same accepted revision returns the same project and material links; conflicting identities or units require review, not duplicate registration. After award, change order rather than re-award. |

Before submitting a proposal, verify structured scope, units, quantity, costs, overhead/markup, exclusions and dates. The proposal view should make revision, quoted amount and assumptions visible. Opportunity value is forecast, not committed contract or invoiced revenue. A declined or lost opportunity does not create an awarded project.

### T04–T06: Planning, engineering and procurement

| Transition and trigger | Source fields and generated records | Gate, repeat and revision behavior |
| --- | --- | --- |
| T04 — Planning handoff | Project ID, accepted estimate/revision, commitment dates, scope and documents; create/reuse planning and Engineering checklist tasks, assign owner and due dates. | Project lead confirms scope/questions and engineering readiness. Existing checklist seeds fixed steps; use task/template identity, never duplicate on reload. Keep corrections in task/audit history. |
| T05 — Engineering release | Approved drawing and spec revision IDs, components, BOM item/quantity/unit/finish, routing plan revision, approval evidence and release ID. Create versioned release package and demand candidates. | Engineer proposes; authorized approver checks scope/BOM/route and discrepancies. Customer approval when required. Current engineering queue/route checks are partial; controlled release is proposed. Same release identity cannot create a second demand set. New release supersedes, does not overwrite. |
| T06 — Match and prepare purchasing | At procurement after approved drawings and BOM release, use canonical item IDs, quantities/units, location balances, valid reservations, net issues and allocated inbound supply. Automatically calculate shortages and create supplier-grouped draft PO lines only for uncovered demand. | No re-entry or routine manual matching. Supply Chain reviews exceptions, source prices, pack sizes and lead times; confirms reservation/order. Missing supply source blocks order, not demand visibility. Bind drafts to release and requirement, recompute under locks and prevent duplicates. |

The final BOM is the technical demand, not the sell-price list. Differences from quoted scope are classified as planned engineering detail within the existing commitment, internal variance, or customer scope change. Do not silently increase contract value. A substitution requires a reviewed technical decision and, if needed, customer approval; Supply Chain cannot revise Engineering's approved finish or part specification.

### Single material identity: estimate to procurement

**Estimate once.** Use one workspace catalog: search by SKU, supplier reference and specification; choose an existing material or create a new priced material with a stable identity, base unit and technical attributes. Display live availability where registered, and distinguish not yet registered from zero available. Quote quantity and price are frozen in the estimate revision; there is no stock commitment.

**Award registers, not receives.** A successful award automatically ensures a live inventory registration for each material in the accepted revision. Reuse the existing inventory ID where present, or create/link the new identity at zero on hand with no movement or inventory-value increase. Retain the estimate source and price history. Perform this as an authorized, idempotent award operation; two jobs using the same item must not create two registrations. Unresolved identity/unit conflicts block the affected transition with an actionable review.

**Engineering finalizes demand.** Seed the bill of materials from the awarded material identities. Engineering revises quantities, waste allowances, units and specifications without retyping item information. New approved items follow the same registration rule before procurement. Compare released demand with the accepted estimate and review variances. An approved release binds the exact drawing, BOM and routing versions; subsequent revisions supersede rather than overwrite.

**Procurement generates shortages.** Once approved drawings/BOM exist and the job enters procurement, calculate demand against free stock, existing reservations, allocated inbound and net issues. Automatically create or update unsent draft purchase orders grouped by eligible supplier and purchasing terms; only uncovered demand is purchased, with explicit supplier pack/minimum rounding. Unknown supplier, price, unit conversion or stocking policy becomes an exception rather than an invented order. Show stock-to-reserve and shortages side by side. A buyer confirms reservations and actual orders after current availability and prices are rechecked. No supplier email or purchase commitment is automatic.

**Retire bench stock safely.** The reviewed Inventory page explicitly separates shared live stock from private, workspace/user-scoped browser bench inventory. Remove that separate UI and write path after exporting and reviewing legacy records for duplicate identities, units, locations, real quantities and costs. Import only verified counts through guarded stock adjustments/opening-balance operations; preserve legacy history and prevent double import. Shop consumables can be tagged and assigned reorder levels in the same live inventory, not managed in a separate quantity system.

**Revision and shortage example.** Estimate 30 sheets at a quoted cost; the approved BOM requires 35. If 12 sheets are free and 5 are already ordered and allocated to this job, the new shortage is 18 sheets (35 − 12 − 5). Generate a draft for 18 sheets before vendor rounding; if the supplier sells packs of 5, draft 20 with a 2-sheet surplus shown explicitly. On later BOM revision, recalculate uncommitted drafts and review any already ordered excess or deficit; retain posted receipts and original estimate.

### T07–T09: Commit supply and execute production

| Transition and trigger | Source fields and generated records | Gate, repeat and revision behavior |
| --- | --- | --- |
| T07 — Approve/order and receive | Draft PO and line identity, supplier, unit, quantity, confirmed price, delivery terms; receipt quantity/location, order line and project reservation link. Record order commitment, then immutable receipts and stock movements. | Buyer approves exact draft version; receiver confirms actual receipt (including partial/incorrect receipt). Existing purchase review fingerprint and receipt functions are reused. Receipt idempotency binds request ID to payload; reversals/returns correct history. |
| T08 — Release to Maker | Approved release, readiness evidence, current orders/reservations, component route revision, target dates and QA criteria; create/reuse executable work orders or component-operation plans scoped to release. | Project/production lead verifies all required steps, material readiness and reviewed order token. Current board_release gate restricts Maker; preserve it while introducing the new release contract. Retries reuse work IDs. No automatic machining or bypass of the current strict gate. |
| T09 — Assign and perform | Operation ID, worker/member, planned hours, skills and availability, shift/process times, material issues/returns, QA and completion. Create assignments and actual operational events, update derived progress. | Supervisor reviews assignments/capacity; staff record actual time and operations. People reviewer validates time. Existing component progress and project labor paths reused. Stale routing update returns conflict; rework adds linked operations rather than erasing completed work. |

**Important distinction:** a draft PO is a proposed purchase, an ordered PO is a commitment, a receipt is stock arriving, a reservation earmarks stock, an issue records movement to the job, and a return reconciles unused stock. The Project Workspace must show these separately and never treat a draft or open PO as physical availability. A validated procurement entry after Engineering approval generates or updates shortage-only draft POs. Recalculate under stock locks at confirmation; reserve stock and approve orders explicitly. No draft or award posts inventory.

### T10–T12: Delivery, Finance and Knowledge

| Transition and trigger | Source fields and generated records | Gate, repeat and revision behavior |
| --- | --- | --- |
| T10 — Delivery / installation accepted | Project ID, released package, verified Maker QA, packing list, site/date, recipient, delivered quantities, installation labor and acceptance or punch evidence. Create shipment/install record, tasks and handover evidence (proposed). | Project lead confirms readiness; recipient/authorized internal user records acceptance. Existing Maker routing includes deliver/install steps but a durable delivery and acceptance register is not established. Partial deliveries/punch items remain open; corrections use linked events. |
| T11 — Financial review / billing | Award and approved changes, billable milestones, delivery evidence, net issued materials, PO/receipt cost sources, reviewed People hours/rates, other charges and overhead policy. Produce job-cost reconciliation and invoice drafts (proposed). | Finance confirms rates, cost allocations, taxes where applicable, invoice version and external references; do not send/post automatically. One invoice identity per approved billing occurrence, distinct credit/reversal for correction. Payment is a separately reconciled event. |
| T12 — Closeout and learning | Project/award/release IDs, approved changes, outstanding items, material returns/scrap, reviewed labor, cost and billing status, final documents, completion/lessons. Create immutable job closeout evidence and linked Knowledge record; queue lesson review. | Authorized owner/admin confirms versioned facts. Current production closeout already blocks incomplete operations, open purchases/reservations, unresolved changes and unreviewed time; currently completes project status. Target separates operational and financial closure without invalidating historical snapshots. One closeout per applicable scope; corrections append evidence, never edit confirmed snapshots. |

Delivery and Finance must be live and tested before OPSM describes a job as fully closed under the new workflow. Production closeout remains valuable and should continue to work during the transition. The new final-closeout gate must explicitly classify an unpaid but correctly issued invoice (e.g., accepted receivable with assigned owner) versus missing billing evidence. Do not require all cash to be collected before every operational job closes unless workspace policy expressly requires this; credit balance, collections and legal retention remain traceable.

## 5. Core calculations and data semantics

Use established fixed-precision money and quantity routines at the server/database boundary. Preserve units, source rates and rounding policies in snapshots. Values shown by CORE or Projects are derived from source records, not entered a second time. Reconcile the existing editable project_value, budget and actual_cost fields with the authoritative award/change and confirmed cost sources to prevent drift. The following rules are conceptual; existing costing formulas and policies must be reconciled and regression-tested before adding a financial ledger.

| Metric | Calculation / authoritative evidence | Boundary |
| --- | --- | --- |
| Contract value | Sum of accepted estimate revenue plus approved customer change-order price deltas. | Exclude draft/declined/cancelled proposals. Never add the same change twice; reconcile legacy editable project value. |
| Baseline budget | Cost from the accepted estimate revision. | Preserve original cost even if revised plan differs. |
| Revised cost budget | Original budget plus approved cost adjustments using the existing overhead policy and approved change costs. | Internal variances are not new revenue. Preserve basis and effective version; avoid double counting material revisions and change plans. |
| Open material demand | Approved requirement less net issued quantity, valid unissued reservations, additionally allocatable free stock and valid nonduplicated inbound supply allocated to the job; floor at zero. | Do not count the same receipt/stock/reservation twice; draft POs are proposals. Same item/unit and release; recompute under locks at approval. Record pack-size rounding separately. |
| Available stock | Posted on-hand by location minus active unissued reservations. | Ordered material is inbound, not on hand; a receipt must post before stock is available. |
| Actual material cost | Net consumption/issue cost after linked returns, valued using confirmed cost basis. | Receipt amount alone is not job consumption. Include scrap consumed; reconcile adjustments. Retain source rate. |
| Actual labor | Approved project/process hours × applicable internal rate, plus explicitly reviewed adjustments. | Keep paid/clocked versus reviewed/allocated and quoted hours distinct; missing rate is unknown, not zero. Avoid including the same shift twice. |
| Actual job cost | Confirmed material, labor, other direct costs and applicable overhead. | Specify allocation policy; separate committed cost, accrued cost and cash payment. Avoid double counting supplier bill and issue. |
| Gross job profit and margin | Contract revenue minus actual job cost; margin = profit ÷ revenue × 100 when revenue > 0. | Label job gross profit as defined by cost scope, not company net income; do not equate contract with recognized revenue or cash. |
| Material scrap rate | Confirmed scrap ÷ (used + scrap) for same item/unit with nonzero denominator. | Latest confirmed material closeout for the intended project/package; missing is unknown. Preserve historical snapshots. |
| Estimate variance | Actual minus approved comparison baseline; report dollars/hours and comparable sample coverage. | Distinguish original quote versus revised budget; record explanation for confirmed deviations. |

No AI-generated total may serve as authoritative cost or quantity. Missing prices, incomplete process time, incompatible units or unreconciled records are blockers or explicitly reviewed exceptions, not values to invent. Reporting must identify whether source entries are draft, posted, confirmed, estimated or incomplete. Support currency and units explicitly; first implementation may be USD and the established inventory unit catalog only. Tax/accounting treatment and integration policy require Finance owner approval before financial posting.

## 6. Change, exception and record lifecycle policy

**Before award.** Revise the estimate under its existing identity; save a new revision, retain the submitted revision and record which one was accepted. Corrections to mutable customer contact information update Market and are reflected in current views; issued proposal snapshots remain unchanged.

**After award.** Commercial impact needs a change order (or formally agreed correction path). Internal engineering adjustments with no scope or price impact require a technical revision and documented impact review; they do not fabricate a customer change price. Maintain the existing immutable award and customer change events, current change-order view, work_plan/work_result and Purchasing/Maker handoff acknowledgments. Extend approval to Engineering/Finance/delivery as affected rather than silently marking them complete.

| Change scenario | Required handling |
| --- | --- |
| Customer requests alternate finish | Record request and reason; compare exact released drawing/BOM and released work. Draft technical delta, stock/PO/route and cost/schedule impacts. Obtain customer and internal approvals as required; publish successor revision and notify affected teams. |
| Material shortage/substitution | Keep original item requirement and supplier quote. Propose equivalent item, verify unit/specification, price and lead time; approve substitute before revising demand/PO/route. Reconcile reservations and ordered stock; never delete receipts. |
| Rework or rejected QA | Preserve completed history; create linked rework action with labor/material impact and QA reinspection. Block release/acceptance of affected package until resolved. |
| Late delivery or hold | Review commitments, reschedule with audit, keep commercial and purchasing state visible. Hold blocks new affected releases/operations; define safe receipt/return/reconciliation exceptions. |
| Cancellation | Require reason and authority; resolve open purchasing, reservations, production, deposits/invoices and outstanding obligations independently. Preserve prior commitments and history. A cancelled job is not archived automatically. |
| Post-closeout correction | No alteration of confirmed snapshot. Use authorized correction/reversal or separately numbered follow-on change/job and an append-only amendment, with link and reason. Legacy closeouts remain truthful at their capture date. |

**Approval workflow for changes.** Request → impact assessment → draft → submit → approve/decline → publish approved successor and required handoffs → acknowledge and implement. Track decision actor, timestamp, expected source revision, attachments/reference, approval scope and required downstream acknowledgments. Rejected/unapproved changes must never affect commitments. An approval followed by further changes needs a new revision/approval, not retroactive editing. Where implementation cannot happen atomically across an external system, show pending/failed state and reconcile before continuation.

**Record retention.** Use Active → Archived → Restored; permanent deletion only for explicitly eligible records after dependency and retention checks. Enforce restrictive foreign keys and history guards; prevent cascade deletion of independent records. Restore parent access only through authorized checks without reactivating cancelled commitments. Historical project/estimate/knowledge references must survive archive. Do not expose permanent deletion for immutable events, posted movements, awards, accepted invoices or confirmed historical snapshots.

## 7. Project Workspace interaction specification

Evolve the existing `/projects/[projectId]` route rather than adding another project registry. Keep existing Overview, Tasks, Milestones, Knowledge, Files, Activity and Settings capabilities. Reorganize with purposeful tabs and deep links into specialist modules. A single project header should show project name/reference, linked customer, owner, committed due date, operational status and next required action. Show source-of-truth status, not mock data.

| Target view | Read model and action |
| --- | --- |
| Overview | Current stage/readiness, next action, blocked items with owner/due date, milestones, timeline and job summary. Action opens the exact record to work on. |
| Commercial | Market opportunity/customer, accepted estimate revision, quote documents, original/revised value, change-order register and approval status. Edit customer in Market; revise quote in Estimates; approve changes through existing controlled action. |
| Engineering | Design queue/checklist, document register, revisions, approvals, BOM and affected changes. Open drawing or release; no uncontrolled CAD write. |
| Materials | Approved demand vs available/reserved/ordered/received/issued/returned, uncovered shortages, supplier-grouped draft POs, quote links and exceptions. Actions route to Supply Chain. |
| Production and QA | Released instructions, component operation plans and progress, dependencies, QA/rework, release evidence and delivery readiness. Actions route to Maker. |
| People | Assignments, project hours, open/reviewed time and schedule conflicts. Hide confidential rates outside authorized roles. |
| Financial | Original/revised budget, committed/actual cost, invoice drafts/status, payment status, profit and variance; source drill-through and exceptions. Hide amounts from restricted roles. |
| Documents | Linked, access-controlled drawings, proposals, change evidence, packing lists and procedures. Revisions/lifecycle belong to owner, not copied into another folder by default. |
| Closeout / Knowledge | Completion checklist, blockers, production/financial reconciliation status, acceptance evidence, final snapshot, lesson review and improvement actions. |
| Tasks / Activity / Settings | Existing task/milestone operations, attributable business event timeline, job settings and lifecycle; preserve deep links and permissions. |

**Navigation rule:** one job-specific work surface with an explicit next action; module dashboards remain work queues, reports and bulk management. Return to the same project/tab after specialist work. Avoid a separate duplicate task for every module's task. A badge alone is not enough: show why blocked, who can act, and the source link. Disabled actions explain required approval. Stale pages refresh before writes; drafts unsaved on navigation require protection.

## 8. Automation and integration contracts

Implement one service operation for each validated business action and expose that operation to both Project Workspace and the specialist module. Navigation must not perform business writes. Use the existing PostgreSQL transactions and role checks as the initial orchestration mechanism; do not introduce a distributed event platform just to link modules.

| Automation class | Policy |
| --- | --- |
| Automatic | After validated award, register/reuse material identities without posting stock; after approved release and procurement entry, calculate shortages and create/update draft POs. Derive totals/readiness, create tasks/demand, audit and reminders. Automatic quantities and prices use deterministic formulas and approved input. |
| Confirmed | Award, design release, substitution, reservation/issue when committing stock, order placement, assigned work, change approval, financial document issue, completion/closeout. Show exact version and impact first. |
| AI-assisted | Draft scope, suggest templates/material options/routing assignments, summarize changes/blockers and explain variance. Show evidence and uncertainty, allow edit/reject, use restricted project context. AI cannot commit a purchase, edit a posted ledger, approve a release or alter rates. |

### Proposed event/action envelope

For every state-changing handoff, store a stable action/event ID, workspace ID, project ID when awarded, source record type/ID, exact source version or fingerprint, event kind, actor, occurred timestamp, request/idempotency key, related record IDs, correlation ID, outcome and reason. Example kinds: `market.estimate_linked`, `estimate.awarded`, `engineering.released`, `materials.prepared`, `purchase.received`, `maker.released`, `people.time_reviewed`, `delivery.accepted`, `finance.invoice_issued`, `project.closed`, `knowledge.lesson_reviewed`. Existing audit action names need mapping; these proposed names do not imply existing endpoints.

- **Synchronous writes:** within one transaction, validate session/current workspace, capability, lifecycle, source version, state prerequisites and unit/price rules; lock in consistent order; apply only intended changes; write audit and idempotency result; commit or roll back all. Return created/existing record IDs and a new version.
- **Idempotency:** unique key on workspace + business occurrence, not just browser click. Same key and same validated payload returns prior result; same key with different payload rejects. Examples: one estimate link per opportunity; one award per estimate; one preparation per release plus requirement; unique receipt occurrence; one generated operation per release + component + operation; one closeout event per scope. Existing constraints and source-specific keys take precedence; do not create a second identity system.
- **Concurrency:** use unique constraints and lock/compare-and-swap on reviewed revision, worker assignment, availability, quantity and project state. Two authorized users clicking the same action never double-reserve, double-award or double-post. Stale review receives a conflict and explicit refresh/review message.
- **External side effects:** after commit, a durable outbox (proposed) may queue integration exports, notifications or billing synchronization. Retry with destination idempotency; record attempted/succeeded/failed; no ability to assume successful send. Reconcile rather than issuing duplicate invoice/PO. No public or external dispatch during pilot without approval.

### Autodesk and accounting boundaries

Engineering's first controlled integration is a local metadata export tied to a selected project/release, not a live Autodesk connection. AutoCAD title block and finish/hardware schedule should reference the same approved metadata used in OPSM. Geometry and native design relationships remain CAD-owned. Later adapters for AutoCAD, Inventor, Fusion and Revit use stable document/revision IDs, explicit units, content hash and a mapping report; imported BOM or revision creates a proposed delta. Users approve it before impacting reservations, PO, scope or instructions. Do not promise native CAD behavior until product/version/license/transport are validated.

Finance starts with confirmed operational costing and draft billing. Select accounting system-of-record boundary (e.g., OPSM job subledger plus external general ledger) before integrating QuickBooks or another accounting system. External invoice/payment IDs must be mapped and reconciled; maintain explicit source of truth per field. Never maintain two independent writable ledgers for a single posting. Access tokens are scoped, revocable and server-side, not embedded in drawing templates or exposed to clients.

## 9. Access, approvals and integrity

Current workspace roles are owner, admin, manager, member and viewer. Preserve all existing server-side checks until a separately reviewed permissions design is approved. Suggested functional capabilities below are target business roles, not new database roles or permission changes. Small teams may assign more than one capability to the same person. Distinguish internal approval from customer acceptance evidence.

| Action / information | Target decision owner | Current baseline note |
| --- | --- | --- |
| Customer/estimate preparation | Market/estimator with edit permission | Market owner/admin/manager edits; award existing project editors include manager, new project creation has stricter role checks. |
| Award, commitments, customer changes | Authorized project/commercial approver | Customer change writes owner/admin; approval checks current contract, sequence and confirmation. |
| Technical revision/release and substitution | Engineer prepares; authorized technical approver releases | Engineering queue and routing editor exist; separate release capabilities proposed. |
| PO purchase approval, stock posting | Authorized buyer/stock receiver | Existing purchasing/stock paths enforce their own selected-workspace roles and guarded stock functions. |
| Operation, shift and assignment | Assigned worker/supervisor; time reviewer | People owner/admin/manager reviewers; member may clock time. Preserve source-level access checks. |
| Financial postings and confidential rates | Finance-authorized reviewer/owner | Finance prototype has no production posting lane; operational closeout and Knowledge cost views restricted. |
| Final closeout / improvement | Owner/admin or explicitly granted approver | Current production closeout and Knowledge improvement workflow owner/admin. |
| Read-only review | Viewer and permitted roles | Read operations honor workspace membership; cost/payroll/financial notes require separate authorized projection. |

Every action needs server-side authorization for selected workspace, target record and permitted transition, including direct API calls. Users cannot assign a different workspace ID, project or source revision to bypass checks. Enforce active membership, appropriate session validity, and concurrent switching protection in the database transaction. Restrict financial amounts, private notes and labor rates by role at the server, not through hidden CSS. Audit logs should record decisions and source IDs without leaking restricted free-text fields. File uploads and external integrations require scoped access, type/size validation, safe serving and revocation.

## 10. Knowledge as the learning loop

OPSM's learning capability is grounded in confirmed operational evidence. The existing production closeout snapshot records the awarded/revised commercial basis, confirmed job actuals, material source and components. Migration 075 automatically creates a related Knowledge library entry for each production closeout including a historical backfill, while preserving the underlying snapshot. The prepared 076 update adds Project, Labor, Material and Supplier Intelligence, review decisions and improvement events.

Target behavior: closeout produces traceable review evidence. Knowledge compares comparable historical estimate and actual records; People-reviewed process times remain separate from manually confirmed total hours. Material usage and scrap are grouped by item and unit, with coverage and missing values visible. Supplier quote history is not the same as current price availability. Approved improvements may propose a revised SOP, template, process time allowance or rate, but the relevant owner must publish a new version through that module. Evidence links and implementation notes remain auditable.

Do not describe Knowledge as self-training or autonomous rate optimization. In the first pilot, a human reviews each lesson and can approve, dismiss or mark an improvement implemented. Later AI may retrieve relevant, authorized prior records to suggest a baseline and explain confidence/sample size. The estimator explicitly accepts or modifies an assumption; the estimate preserves the chosen input and supporting evidence.

## 11. Acceptance scenario: 24 walnut reception panels

The following is a synthetic test, not a real Fibonatree contract or price commitment. Use it in a disposable pilot workspace. Let Brandon and Dana operate concurrently in separate browser sessions.

| Step | Pilot activity | Expected result |
| --- | --- | --- |
| 1 | Dana creates Harbor & Finch Hospitality as customer, contact and lobby panel opportunity; quantity 24, requested installation Feb 19, 2027. | One customer/opportunity; unknown measurements flagged rather than invented. |
| 2 | Brandon creates quote from Market; confirm 24 panels, units, materials, routing hours and finish allowance; save revision 1 and revise proposal. | Source customer/title prefilled; one estimate with two preserved revisions; no project before award. |
| 3 | Dana records acceptance of revision 2; both users retry the award. | One project, one award, one live item per canonical material; newly registered items start at zero on hand. Opportunity Won; original revision preserved. |
| 4 | Brandon completes planning, develops drawing revision A, finish schedule and BOM, approves routing, then releases. | Exact engineering package governs demand; reloading does not duplicate tasks or demand. |
| 5 | Dana enters procurement after approved BOM; deliberately create shortage and partial receipt. | Automatic identity links and shortage-only POs; confirm stock reservation and order. Receipt quantities reconcile. Maker remains blocked until procurement gate passes. |
| 6 | Customer requests alternate finish after approval. Enter a $1,200 price change and $600 added cost (illustrative). | Draft does not change contract; approval updates contract once, successor specs and impacts are visible; team acknowledgment required. Original drawing/award preserved. |
| 7 | Release Maker; assign/clock reviewed labor; record an actual rework operation and return/scrap. | Progress and actuals persist; used + scrap reconciles with net issue. Late/stale submissions reject or re-review. |
| 8 | Complete production QA and material closeout; confirm delivery/installation and acceptance with a punch item then resolve it. | Production data frozen; proposed delivery workflow tracks partial and final acceptance separately; no premature job completion under target rules. |
| 9 | Review job cost and billing, mark appropriate invoice/payment status, complete final job closeout. | Finance shows source-based actuals, outstanding receivable if applicable; exactly one final snapshot. |
| 10 | Review Knowledge lesson, propose improvement to finishing allowance; approve and implement through owner. | Linked evidence, review and decision history retained; no automatic rate change. |

Expected numerical check (synthetic): accepted contract $28,800; original budget $19,200; approved change $1,200 with $600 incremental budget under the test assumption of no additional overhead; revised contract $30,000 and budget $19,800. If confirmed actual materials $8,100, labor $9,500, other $1,000 and overhead $1,900, actual cost $20,500; cost variance +$700 against revised budget; gross job profit $9,500 and margin 31.67%. Invoice or cash received must not be inferred from the contract. These figures are test fixtures only; use current OPSM validated formulas and reject any double-cost attribution.

## 12. Development sequence and release gates

The development plan should follow integration dependencies rather than finishing every screen in isolation. Do not rewrite previously committed modules solely to change their labels. Keep migrations forward-only and preserve rollback/backup procedures. These are proposed increments, not calendar commitments.

| Increment | Required scope and exit |
| --- | --- |
| P0 — Baseline reconciliation | Confirm latest branch/commit, installed prepared updates, actual database target and migration history; backup and isolated migration rehearsal. Validate CORE, Market and Knowledge Phase A. Verify checklist mapping: migration 062 stores Purchase as step 8 and Match as step 9, while the API displays Match first. Keep stable IDs, not numeric sort order. Check status semantics, current material identities, browser bench records and known pilot failures. |
| P1 — Commercial continuity | Verify Market→Estimates→award→Projects on both new and legacy records; add missing structured scope/contact/site links and approval evidence. Introduce canonical material selection and award-time registration; verify concurrent award/retry, zero-stock registration and unchanged existing balances. |
| P2 — Project Workspace coordination | Add server-derived readiness and next-action read model, source deep links and business-event timeline. Do not add competing status or duplicate CRUD. Test selected workspace/permissions, refresh and draft navigation. |
| P3 — Engineering control | Drawing register, controlled revision/spec/BOM, source hash, explicit release and approvals. Reuse existing CAD CSV foundation; test changed BOM, stale approval and unauthorized release. |
| P4 — Material-to-production handoff | Retire browser bench stock after reviewed migration; retain live ledger. Bind approved release to identity-linked demand and automatic shortage-only draft POs at procurement. Preserve receipt/issue/return; test revisions, sourcing gaps, partial receipt and concurrent stock contention. |
| P5 — Maker, People and delivery | Strengthen QA/rework, work/assignment evidence, clock and labor review; add durable delivery/installation handoff and punch/acceptance. Verify no duplicate work order; do not fake completion. |
| P6 — Finance and final closeout | Replace demo with workspace-scoped job costing and approved draft billing, reconcile financial source and operational closeout. Select ledger/integration boundary before external posting. Test duplicate invoice prevention, credit/reversal, unpaid receivable and closeout blockers. |
| P7 — Learning, optimization, pilot | Verify Knowledge history and approved improvements, feedback into future estimates by explicit choice. Complete two-user pilot, regression/security tests and production packaging. Add AI assistance incrementally after deterministic workflow passes. |

P2 starts with read-only projections in parallel with the later module work; the final Project Workspace tabs are enabled only as their underlying capabilities become live. Preserve stage-based current work while introducing each new flow behind appropriate workspace/feature gating. No new default behavior should make already-closed projects appear erroneously incomplete due to historical missing data.

### Required acceptance tests

| Test | Pass condition |
| --- | --- |
| Identity and scope | Customer/contact/project links persist through path; standalone projects remain valid; no duplicate or guessed backfills; same reference in another workspace leaks nothing. |
| Concurrent retry | Simultaneous create/award/reserve/receive/release/close requests create one occurrence; changed payload/version returns a clear conflict. |
| Authorization | Viewer cannot mutate; role-restricted cost/notes absent from serialized response; stale workspace/session denied; connector cannot bypass scope. |
| Revisions | Issued quote, released drawing, original plan and historical data remain unchanged; successor references and affected-team acknowledgment visible. |
| Material and labor | Same material reused from estimate to released BOM and PO; registration once at zero stock; no pre-release PO; shortage-only drafts and concurrent reservations reconcile. Test partial receipt, returns, scrap, time and legacy migration. |
| Financial | Approved budget and actual costs reconcile without double attribution; invoice/payment statuses differ; duplicate send/post prevented; reversal preserves original. |
| Exception lifecycle | Hold, cancellation, partial delivery, rework, lost opportunity, archive/restore and post-closeout correction preserve independent records. |
| Pilot and build | Brandon and Dana can run three jobs each: one full lifecycle per person first, then four concurrent jobs; verify latest branded build, clean workspace, documented findings, backup and restore rehearsal, lint/types/tests and standalone assets. |

### Pilot measurement plan

Record a baseline using the current validated workflow, then repeat on the improved workflow with comparable fictitious job complexity. Log timestamps and counts, not impressions alone. No targets are promised until baseline is measured.

| Measure | Collection method |
| --- | --- |
| Duplicate entry and navigation | Count manually re-entered fields and module switches per completed job. |
| Lead and handoff times | Inquiry→saved proposal, award→technical release, release→production start, completion→financial/closeout review. |
| Data quality and workflow safety | Count missing/conflicting links, stale-action conflicts, duplicate generated records (target zero), blocked actions with actionable reason. |
| Automation usefulness | Drafts accepted without correction / reviewed drafts; log correction reason and manual override. |
| Job performance | Compare expected vs actual labor/cost, material reconciliation and open items; use comparable data only. |
| User feedback | Brandon and Dana separately record tasks they could not find, redundant inputs, confusing status and time spent resolving exceptions. |

## 13. Decisions requiring owner approval

Brandon accepted the project-centric architecture and revised the material workflow on December 23, 2026. The recommendations below guide implementation; remaining approval/capability and policy details require verification. No application or database changes were made in preparing this revision.

| Decision | Recommendation |
| --- | --- |
| Job coordination | Adopt Project Workspace as post-award primary surface; specialist modules continue to own records. |
| First pilot scope | Preserve one opportunity→one evolving estimate; allow existing standalone estimates/projects; defer split release/awards and multi-currency. |
| Technical ownership | Engineering owns approved BOM/spec/release; Maker owns actual execution/routing records; shared component identity referenced across both, not recreated. |
| Commercial changes | Customer change orders own approved price deltas; technical internal variance tracked separately, not silently converted to revenue. |
| Procurement release | Accepted: register materials on award; no PO generation until approved Engineering release and procurement entry. Generate shortage-only drafts, buyer approves order; preserve receipt/review gate. Partial release later. |
| Closeout | Separate production completion, delivery acceptance, billing reconciliation and final job closure; unpaid approved receivable may remain assigned, policy subject to Finance review. |
| Finance boundary | Build operational job costing and draft invoices first; choose source-of-truth ledger and accounting integration before issue/post automation. |
| Approvals | Keep current workspace role restrictions until capability mapping and separation-of-duty policy reviewed; use explicit approval for commitments. |
| Knowledge and AI | Approve lesson-driven suggestions, never automatic changes to standard rates/financial/stock records. |

**Recommended next action:** complete P0/P1 verification, starting with Market-to-award continuity and canonical material registration. Confirm legacy stock reconciliation and authorization design before enabling writes. Only after that should we extend Engineering and downstream modules.

## Appendix A. Reviewed source map and implementation notes

Source locator: reviewed repository snapshot corresponding to the Windows project root `C:\Opossum-Allocation-Review`. Paths below are repository-relative, so they remain usable in Git or VS Code. In the reviewed scratch copy, the migrations folder is represented as `migrations/`; the Windows runner uses `database/migrations/`. Prepared update files are not proof of deployment. Source review supports the baseline observations above; proposed behaviors are design requirements.

| Evidence area | Repository locators and observed behavior |
| --- | --- |
| Identity, authorization, lifecycle | `database/migrations/001_initial_core.sql` (registry, membership); 002 (projects/tasks); 013–014, 025–027 (guards/identity/truncation). `src/lib/authorization/currentWorkspace.ts`, `transactionAccess.ts`, `workspaceSelection.ts`, `selectedWorkspaceAccess.ts`. |
| Market and quote | 029–038 (estimate/revision/award); 074 (CRM and one opportunity link); `src/lib/market/store.ts` (seed/link/Won projection), `src/app/api/estimates/route.ts` (server seed and totals), `src/app/api/estimates/awards/route.ts` (transactional award, exact revision, create/link, retries). |
| Project coordination | 010–011 (milestones/stages); 044–045, 058, 060–062 (planning/purchasing/review). `src/app/api/projects/checklist/route.ts` (review tokens, stock locks, drafts, stage gates). `src/app/projects/[projectId]/ProjectWorkspaceClient.tsx` (existing tabs; Files/Activity placeholders). |
| Engineering / CAD | `src/app/engineering/page.tsx`, `EngineeringQueue.tsx`, `src/lib/engineering/projectCadMetadata.ts`, `docs/engineering-integration.md` (queue, component routing and CSV only; future controlled documents/adapters). |
| Materials / supply | 015–028 (inventory foundation, balances, history/guards); 039–043, 046–047, 054–057, 063–065 (matching, procurement, transactions, pricing, revisions); `src/app/supply-chain/page.tsx` (combined navigation); `src/app/api/projects/materials/route.ts`, `src/app/api/suppliers/route.ts`, `src/lib/projects/materialRequirements.ts`. |
| Maker / People | 048–052 (clock, reviewed process time, routes, cost); 059–060 (component work/release); `src/lib/maker/load.ts` (operations, deliver/install labels); `src/app/api/people/time/route.ts`, `src/components/projects/ProductionBoard.tsx`, `src/lib/projects/laborCost.ts`. |
| Changes | 068–070 (immutable change events, receipt handoffs and work plan); `src/app/api/projects/change-orders/route.ts`, `src/app/api/projects/change-handoffs/route.ts`, `src/lib/applyChangePlan.ts`. |
| Finance / closeout | `src/app/finance/page.tsx` explicitly uses demo transactions; 056, 066 (confirmed material and production closeout); `src/app/api/projects/production-closeout/route.ts`, `src/lib/maker/productionCloseout.ts` (guarded actuals and margin). |
| Knowledge / CORE / AI | 009, 053, 056, 066, 072, 075, prepared 076; `src/app/knowledge/KnowledgeWorkspace.tsx`, `src/lib/knowledge-intelligence/store.ts`, `src/app/api/knowledge/intelligence/route.ts`; `src/app/api/dashboard/operations/route.ts`, `src/app/api/ai/business-context/route.ts`. |
| Proposed product direction | User-approved “OPOSSUM CORE — Market to Closeout Workflow” (December 23 planning conversation). This specification standardizes public branding as OPSM. |
