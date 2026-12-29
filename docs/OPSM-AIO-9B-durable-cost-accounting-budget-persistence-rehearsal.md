# OPSM-AIO.9B — Durable cost accounting and budget persistence

## Checkpoint and scope

AIO.9 is the verified in-memory reference ledger. Migration 088 is an additive
PostgreSQL candidate, not a production deployment. It follows the isolated
migration 087 checkpoint. The rehearsal runs only against the loopback
opossum_dev_migration_test database owned by opossum_dev_user. DDL and synthetic
fixtures share one transaction; no migration history record is inserted, and
ROLLBACK is mandatory. The runner compares the AI catalog, migration history and
fixture absence afterward. It refuses an already installed 088 or a mismatched
baseline. No primary database connection, live provider, payment, subscription,
invoice, job execution, dependency modification, Git commit or push is included.

## Durable ownership and records

- ai_meter_accounts: workspace-scoped serialization anchor.
- ai_meter_periods: immutable, bounded, non-overlapping UTC time windows and
  integer microunit limits, with a single currency per period.
- ai_meter_rates: immutable registry/provider/model/price/currency snapshots;
  one price per registry/model and no reinterpretation of a historical price.
- ai_meter_requests: durable request/run identity, initiating actor/session,
  policy version, fingerprint, token bounds, request limit and fallback bound.
- ai_meter_attempts: one durable identity per attempt, immutable reservation
  terms, expiry, exact held/settled exposure, usage, disposition and revision.
- ai_meter_events: append-only revision and receipt history; workspace-wide
  receipt uniqueness. Restrictive foreign keys prevent dangling cross-scope
  associations.

## Transaction rules

For accounting operations use READ COMMITTED and acquire the workspace account
row lock before reading exposure or modifying the ledger. Higher isolation is
explicitly rejected; a stale transaction snapshot must not authorize a new
reservation. The current period exposure is calculated from attempts under the
same lock rather than independently maintained mutable counters. Request
headroom is cumulative across attempts. Rates are integer microunits per million
tokens, and each usage direction is rounded upward using exact numeric
arithmetic. Actual costs can exceed JavaScript safe integer range; database
numeric results must be handled as exact decimal strings by future services.
Only bounded reservation arguments use safe-integer limits. No floating point
arithmetic, currency conversion or automatic rate discovery is used.

A reservation holds its full bounded cost. Begin rechecks scope and budget
blocking. Known unused holds may release; expired unstarted attempts release.
Inflight expiry and uncertain or estimated evidence retain a reconciliation
hold, at least the original reservation or higher provisional exposure. Trusted
reported usage may settle; an overrun is recorded without discarding incurred
cost and blocks further spending. A token-bound breach remains blocking even
at a zero rate. Unresolved previous-period attempts (including zero-cost ones)
and historical overruns block new-period reservations. Late settlement is
attributed to the original period. There is no reset/unfreeze or period rewrite.

Fallback is conservative: same provider, no repeated model, bounded sequence,
eligible confirmed failure only, and unchanged request terms with sufficient
remaining request and period headroom. A matching receipt replay is idempotent
and returns the current row, not an old historical snapshot; conflicting
receipt reuse is rejected. The event row preserves historical receipt evidence.

## Authorization and limitations

Existing ai_job_actor checks current workspace membership and session validity.
Initiating identity/session is bound to normal transitions; independent owner
reconciliation requires a different actor and exact revision. Reconciliation
cannot waive positive reported usage as no-charge. All six tables use forced
row-level security, owner-only policies, restricted ACLs; functions are invoker
rights with pinned search paths. These are trusted owner-only rehearsal
procedures, not a privilege boundary against the database owner or superuser.
No runtime role, selected-workspace adapter, authenticated provider receipt,
rate publishing service, threat-tested application boundary, or API is enabled.
Direct owner SQL/DDL is not a supported application access path. The service
must derive actor/session, route, policy, and rate facts from trusted sources,
not accept arbitrary caller claims.

## Verification and gates

The package pins 233 prior source files and 85 prior migrations, stages exactly
three additive files and repeats 264 focused AI tests. The SQL rehearsal
exercises 60 behavioral checks plus pre/post catalog, ACL and rollback checks.
Synthetic model rates are fixtures only, not actual provider price data.
The isolated database remains at 087 upon success.

AIO.9C: controlled isolated installation, committed multi-connection
serialization, conflicting/replayed receipt races, cross-workspace and
restricted-role denial tests, restart recovery, cleanup and history integrity.
AIO.9D: typed durable metering services, trusted auth/price/receipt bridging,
durable job/attempt coordination and formal closeout. Live dispatch, customer
billing and primary migration remain separately approved activation gates.
