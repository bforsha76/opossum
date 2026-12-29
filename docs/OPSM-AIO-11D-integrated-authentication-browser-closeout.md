# OPSM-AIO.11D — Integrated authentication, browser verification and controlled closeout

Status: implementation and verification procedure. Closeout is conditional on the local transcript showing all gates, not on installation alone.

## Boundary

The AIO.11C feature remains disabled unless explicitly enabled in the approved local development target. The disposable test mode additionally requires the exact generated database name (opossum_aio11d_db_ followed by 12 lowercase hexadecimal characters), matching explicit binding, local PostgreSQL 16 port 5432, opossum_dev_user, development environment and exact http://127.0.0.1:3018 origin. The application pool and both API runtimes share the gate; the runtime also checks actual database identity. Ordinary use cannot select a disposable database. No production change or global feature enablement.

## Procedure

Review repository instructions and approve the disposable exercise. The installer verifies the synchronized AUDIT.2E commit, AIO.11C hashes, approved prior tracked edits and staged index. It installs five new files and four exact preimage-checked edits (one tracked and three previously untracked). It performs targeted strict TypeScript checks, 404 unit tests and 41 independent offline evaluation cases. No dependencies are installed.

The browser harness reads only DATABASE_URL from the existing local configuration, verifies local connection restrictions and obtains admin authentication via masked prompt. It uses the existing migration-test database for read-only history, metering catalog and AI-table count comparisons. It creates a new uniquely named database and clean-installs the 86 exact migration files through 088. No changes to existing databases or roles. Synthetic users, session hashes, workspace memberships, and active and archived records are inserted only in the new database. Cookies exercise the actual session validator and workspace selection; login/password issuance is not tested.

The harness copies application source into a temporary app directory without copying environment files; creates a dependency junction, starts an owned loopback-only Next development process with an allowlisted environment, and exercises existing installed Chromium headlessly. R1: The preview-off and preview-on phases each use a freshly copied app directory and their own process lifecycle state. The first process must close and release port 3018 before its directory is removed and the second copy is created. No Next development cache or lock is carried between phases. Safe diagnostic categories and numeric startup status are recorded without raw server logs. Browser non-loopback requests are blocked, no AI provider credentials are inherited, and no live provider is invoked. No operational actions, approvals, durable AI writes or AI charges are enabled.

## Acceptance gates

1. Disabled APIs reject authenticated context/picker; disabled dashboard retains original conversation.
2. Real session cookie and invalid/absent session behavior; origin and malformed request rejection.
3. Cross-workspace, wrong-kind, archived and nonexistent selections fail closed.
4. Viewer receives only industry reference evidence; owner/admin retrieve explicitly scoped provenance.
5. Picker pagination, metadata minimization, and evidence truncation/unmatched completeness.
6. Desktop browser interaction, escaped text, role downgrade, stale response after clearing.
7. Real workspace selector rejects prior scope; mobile viewport geometry and retrieval; revoked session clears evidence; viewer browser has no private picker.
8. Sixteen grouped live checks pass; AI-table row counts remain unchanged. Temporary application, owned process and disposable database are removed; existing isolated baseline is rechecked.
9. Final file inventory and hashes match; Git index remains empty; signed-off transcript marker is present.

If any gate fails, preserve repository and upload the redacted transcript. Do not retry blindly. If cleanup fails, the transcript identifies the disposable database name; do not drop unrelated databases. No primary connection, migration to an existing database, production build, production deployment, provider activation, Git commit or push belongs to this stage. Browser geometry is an automated viewport check, not a full visual design or accessibility audit. Production role, real provider qualification, data egress, operations and release gates remain separate.
