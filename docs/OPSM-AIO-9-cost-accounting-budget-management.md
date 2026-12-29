# OPSM-AIO.9 — Cost accounting and budget management

## Scope

This is the provider-independent, synthetic reference accounting checkpoint,
not a customer billing implementation or durable budget installation.
The existing AIO.1–8 contracts, schema, services and live-dispatch gates
remain unchanged. Four additive files supply contracts, a reference ledger,
regression tests and this documentation. No real prices, model calls,
currency conversion, invoice, payment, quota purchase, database migration,
or provider configuration is added.

## Accounting contract

- One bounded ledger instance represents exactly one trusted workspace and
  explicit budget period, with a fixed currency, start/end, integer limit and
  immutable routing policy. Configuration is server-owned fixture data, not
  browser/model inputs. Only AIO.7 current owner's/admin's synthetic human
  context is accepted; advisory requests require authority ceiling 1 or 2.
  Draft and restricted routes are denied by the existing gates.
- All currency amounts are millionths of the configured currency unit.
  Registry prices are currency microunits **per million tokens**. Input and
  output cost are rounded upward independently, matching AIO.2 routing.
  Integer arithmetic uses BigInt; even observed charges beyond JS safe integer
  range are preserved as decimal strings. No floating-point dollars or
  unknown-as-zero billing. Zero is eligible only when verified price is zero.
- The ledger calls the existing deterministic AIO.2 route selection and
  computes its own bound from the immutable validated registry, verified price
  version, input upper bound and output maximum. Verify equality with route
  estimate. No caller-supplied cost, currency, price schedule, fallback history,
  provider identity or authority. Freeze rate snapshot and registry version
  for every attempt. Replays cannot silently reprice.
- Request and run identities are bound in both directions; attempt IDs are
  idempotent within ledger scope. Same attempt replay returns previous current
  state only when normalized request, run, creator, configuration, registry
  version and selected price match. Receipt IDs are independently unique
  and exact replay returns the original transition snapshot, which can be older
  than current state. Inspect current state explicitly before new operations.
- Reserve pessimistic upper bound before the synthetic logical begin marker.
  Exposure = held + settled; admission requires exposure + requested upper
  bound <= period limit. Available = max(limit - exposure, 0). Selection is
  conservative: if the best route exceeds workspace budget, reject rather
  than silently rerank or weaken policy. One active/unreconciled attempt per
  request. Retain at most 256 attempts including terminal history.
- No asynchronous gap between check and reservation in a single instance.
  Concurrent JavaScript callers share the same synchronous state machine.
  Independent ledger instances do NOT share state; no cross-process guarantee.

## Settlement and retry

| State/event | Accounting effect |
|---|---|
| Reserve | Hold full verified upper-bound charge |
| Begin | Keep hold; no provider call |
| Explicit cancel/expiry before begin | Release unstarted reservation |
| Confirmed no-inflight + reported usage | Settle exact actual cost even if response failed or malformed |
| Confirmed not dispatched + unknown usage | Release only with trusted no-dispatch evidence |
| Unknown, estimated, ambiguous, contradictory usage | Reconciliation required; retain max(reservation, computable reported/estimated exposure) |
| Expired inflight attempt | Reconciliation required; never assume no charge |
| Separate current owner + exact revision + synthetic final reported usage | Settle exact amount against frozen original rate |
| Separate owner + confirmed no-charge evidence | Release only if not contradicted by positive reported usage |
| Observed token or charge overrun | Keep exact measured/provisional exposure, flag attempt and sticky period block |

A reservation expires after no more than 120 seconds or the period boundary.
Maintenance is explicit and owner-only. New reservations/begins outside
the period are denied; late settlement or review remains possible for holds
from the original period. No automatic budget rollover or unfreeze operation.

Unknown usage is never silently settled at zero. Holding a bounded estimated
exposure does not guarantee the actual vendor invoice cannot exceed it.
A token-bound or charge overrun blocks new reservations and begins (including
already reserved work) and records actual overage without hiding debt.
Existing in-flight usage can still settle and unstarted reservations release.
There is no automatic recovery from a sticky block in this checkpoint.

Fallback is derived exclusively from prior ledger entries and AIO.2's fresh
registry/allowlists, rate/prior model constraints and request ceiling.
Only a completed/released attempt with confirmed no in-flight operation,
an eligible unavailable/rate-limited failure, and known settled accounting
can permit fallback. Unresolved usage, timeout/ambiguous outcome, success,
unstarted release, disallowed failure or overrun blocks fallback. A new
fallback consumes a fresh price reservation, includes prior settled charges
against both request and workspace ceiling, and cannot reuse a prior model.

The server-only gateway metadata bridge extracts correlation, outcome,
usage and sanitized category from a trusted AIO.3 gateway result. It verifies
attempt/run/request and selected registry/provider/model/price binding for
a dispatched result, never stores prompt, response body, raw diagnostics
or retry flags. It is a synthetic adapter, not proof of provider billing.
No gateway dispatch path is modified or enabled.

## Reporting and audit

Immutable workspace totals, held/settled/available/overage, attempt count,
unresolved count and blocked state. Creator-only attempt inspection;
workspace owner/admin can view sanitized aggregate/event metadata.
Each transition emits ordered synthetic audit metadata with revision,
receipt identity, status and amounts. The reference ledger cannot survive
process restart, does not enforce persistence, and its in-memory history
cannot constitute commercial billing or audit evidence.

## Required durable implementation and activation gates

AIO.0A.3 requires durable atomic budget enforcement before customer traffic.
AIO.9's reference checkpoint is not the final durable acceptance gate:

1. Reconcile migration 087 baselines and design an additive migration for
   tenant-scoped periods, attempt ledger, receipt deduplication, immutable
   price snapshots, reserved/settled aggregate and append-only audit evidence.
   Use constrained integer NUMERIC (e.g. NUMERIC(38,0), documented maxima)
   for aggregates and exact costs beyond BIGINT; never cents rounded early.
   Scope composite foreign keys by workspace, prevent overlapping active
   periods, and preserve attempt/request identity across period boundaries.
2. Reserve under short transactions with authoritative DB clock, exact
   idempotency, row locks or conditional update of shared budget aggregates.
   Check immutable verified rate/currency, authorized route, token bounds,
   per-request cumulative spend, provider enablement and actual role/tenant
   authority. Make reservation and attempt/event commit atomic.
3. Do not hold locks during provider calls. Use a durable dispatch marker,
   immutable per-attempt correlation and separate fenced settlement; do not
   automatically release on crash or timeout. Require reliable, independent
   billing receipts and separate owner review of ambiguous/estimated usage,
   correction records, overrun and incident handling. Preserve old period
   holds and late charges, never shift them to a new allowance to evade caps.
4. Distinguish internal estimates from vendor invoices; actual provider
   usage models may include cached, reasoning or non-token fees, discounts,
   and taxes. The verified AIO.1 two-rate token model is deliberately narrow.
   Do not price unsupported usage at zero. Rate ingestion, invoice reconciliation,
   payment processing and subscription billing are independent future work.
5. Prove multi-connection overspend prevention, attempt/receipt replay,
   stale role and tenant denial, commit-unknown recovery, late/duplicate
   receipts, exact overrun accounting, clean install and rollback, restart
   recovery, immutable audit and bounded retention. Review restricted
   runtime roles, domain authorization and production egress independently.

Only after that work can the durable budget gate be considered verified.
No live inference or commercial charge authorization in AIO.9.

## Verification

The installer verifies the synchronized AUDIT.2E branch/HEAD and 229
existing source pins, 85 unchanged migration sources, all prior AIO.6–8D
additive file hashes, strict targeted TypeScript and server-only boundaries.
It installs four exact-byte additive files without overwriting conflicting
local work. Run 41 new metering tests and 223 existing orchestration unit
regressions (264 total). No live database, provider, Git commit, deployment,
dependency change or production build. Earlier isolated 087 service tests
remain separately verified, not counted as rerun in this checkpoint.
