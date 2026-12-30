# AIO.15B - Automatic authenticated workspace binding

The workspace listing GET remains read-only with respect to workspace selection. Its
selectionBound field confirms whether the current authorized workspace has an
explicit preference for the authenticated session. The shared browser reader
automatically POSTs bindCurrent when an authorized fallback is not bound, then
reads again to confirm the cookie. No raw session or cookie value is exposed by
this contract. All existing cookie attributes and origin checks are retained.

The server verifies the authenticated account, recomputes the selected workspace,
and independently checks active workspace access. A stale or unauthorized explicit
selection is not silently switched to another workspace. The preference never
grants permission. AI execution, metering, separate requester/approver requirements
and closed pilot controls are unchanged.

Browser Web Locks coordinate selection across same-origin tabs; within a tab a
queue is used if Web Locks are unavailable. Without cross-tab coordination a
single authorized fallback is auto-bound, while multiple workspaces require
explicit confirmation in the switcher. Binding errors are surfaced rather than
automatically retried. Existing workspace creation and switching remain explicit.

Regression: client transport tests (including stale account/workspace, denial,
missing cookie, confirmation, concurrent consumers); isolated rollback-only
workspace administration and authentication integration rehearsal; existing
operational readiness and pilot contract tests; TypeScript check.
## Accepted verification and closeout (2026-12-29)

AIO.15A established the workspace selection and integration baseline. AIO.15B
implemented automatic binding through the existing authenticated workspace API.
The R3 targeted correction explicitly awaits the Web Locks callback result to
resolve TypeScript promise inference without changing authorization semantics.

Accepted R3 evidence: 18 workspace client contracts, 37 operational readiness
contracts, 17 operational pilot contracts, direct mocked Web Locks overload
smoke, TypeScript compilation, and isolated rollback-only authorization
rehearsal with migration history and row counts reconciled.

AIO.15C production build passed with verified standalone artifacts and five
compiled API route fingerprints. Two independent authenticated browser checks
(owner and admin) were confirmed by the operator; the browser results were not
independently collected by the automated build runner.

AIO.15D read-only verification confirmed both ordinary database histories at
088, isolated security catalog and empty metering/job foundation, no selected
core integrity violations, forced RLS and scoped runtime permissions, candidate
091 closed in the primary database, all three runtime roles NOLOGIN, unchanged
settled accounting fingerprint, and verified active owner/admin membership.
The service-directory HBA bytes and predeployment backup matched the reviewed
evidence. The ordinary role could not independently view the live HBA catalog
path; the audit did not claim that additional administrative check.

AIO.15E records the exact seven reviewed files in one ordinary Git checkpoint
on the review branch, with offline contract and TypeScript verification and
an independently checked remote commit. No migration, runtime activation,
provider dispatch, credential or HBA change is authorized by this phase.
