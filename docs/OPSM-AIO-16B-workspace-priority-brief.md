# AIO.16B - Controlled workspace priority brief preparation

The first workflow is a project and task priority brief. The Command Center
offers a deliberate Prepare brief action. It uses the existing authenticated
workspace listing and business-context API; it does not change either API.
The browser requires an explicitly bound owner/admin workspace before and
after the business-context read, rejects changed identity/role/workspace,
and does not retry denied requests. Actual access remains enforced by the
existing server endpoint; the browser check is not an authorization boundary
for any future inference.

The bounded projection accepts up to 100 projects and 1,000 tasks, rejects
malformed or repeated record IDs and invalid dates, and counts only returned
records. The established outstanding status rule excludes completed/cancelled
tasks. Deadline calculations use UTC calendar dates. Overlapping categories
are displayed explicitly; they must not be added together as a distinct total.

The prepared local-model contract contains aggregate counts, an as-of date and
a fixed list of recommended review codes. No names, descriptions, titles,
record IDs, user prompts, or session material are included in that contract.
The fixed prompt accepts no arbitrary user text. A future model may rank only
the permitted review codes, once each; malformed output, extra fields or
invented actions are rejected. Model input is not an authorization permit.

The B phase implements deterministic preparation and presentation, not model
inference. There is no transport, worker, provider request, durable approval,
metering reservation, database change, or business execution in this phase.
The existing pilot remains closed. The next isolated phase must independently
reconstruct the evidence server-side and qualify the approval/fingerprint,
local inference, settlement and failure boundaries before any activation.

Regression includes bounded projections, date handling, private text exclusion,
model output validation, same-origin selection confirmations, authorization
denials, identity/role/workspace changes and cancellation.
