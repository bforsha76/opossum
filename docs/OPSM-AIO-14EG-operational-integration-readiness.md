# AIO.14E-G — Controlled operational integration foundation

## Scope and acceptance boundary

After the reviewed AIO.14C-D primary deployment, the active migration source and
both local databases are at 088. This package installs an authenticated read-only
operational readiness endpoint and Command Center panel. It does not activate AI
execution. The 089 and 090 disposable candidate migrations remain outside the
active migration directory. The ordinary database owner is used only for the
read-only status inspection; it must not be used as the execution or worker role.

### E — Runtime authorization

The new status endpoint requires the configured request origin, a canonical
session token digest, an explicit selected workspace, and a current active
owner/admin membership. It uses the existing read-only transaction helper,
rechecks session/membership and database identity before returning a constant
non-authorizing projection, and sends no business record or credential.
It verifies the expected local PostgreSQL identity, migration 086-088 tail,
17 AI tables with forced RLS and owner-only ACLs, and absence of ai_runtime.
The installer independently verifies the complete migration history and the
accepted job/meter security catalog on both databases.

### F — Worker and provider

The qualified isolated gateway, authorization, accounting, and worker services
are preserved byte-for-byte. Their fixture guards are not relaxed. No worker
starts, no job is queued, no provider credentials are read for dispatch, and no
budget or production billing is charged. A genuine operational runtime requires
reviewed new SQL, permanent non-login executor identity, distinct restricted
application/worker logins, fresh transaction-bound current membership/approval
checks, fenced lease claims and recovery, independently verified usage receipts,
and a defined ambiguity/reconciliation path. Do not extend a fixture regex or
grant direct table privileges to accomplish this.

### G — Command Center

The panel is explicitly read-only and activated only by a manual status check.
It does not interpret successful inspection as execution authorization. All
unverified, unauthorized, disabled or expired requests remain unavailable.
Existing simulated and isolated preview behavior is unchanged.

## Remaining activation gate

The next step is to design, rehearse, and independently review the production
runtime migration and exact permanent-role privilege manifest. Only then can
operational job submission, approved provider dispatch, durable worker lifecycle,
settlement, reconciliation, and authenticated end-to-end live checks be enabled
in a controlled workspace. This package is not a commercial release, production
execution sign-off, or proof of successful real-provider integration.
