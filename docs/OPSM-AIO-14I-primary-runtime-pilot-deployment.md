# AIO.14I — Primary runtime pilot deployment

This explicit administrative deployment preserves the ordinary migration
history at 088; candidate 091 is versioned in a separate immutable
ai_operational.deployment_receipt. 089 and 090 remain isolated-only.
The candidate is rendered for opossum_dev and three named roles.
The installer backs up the database and original pg_hba.conf, confines the
two new logins to loopback IPv4 and the primary database using three
role-specific leading authentication records, checks the unchanged remainder
of the parsed HBA rules, and verifies real login/denial behavior. No other
database ACL is changed. Installation is atomic, with no human approvals or
sessions manufactured. The lane is initially disabled. Only after independent
restricted login and isolation checks does it become enabled for the
explicitly selected dedicated workspace (24-hour window). Existing active
workspace owner/admin membership of two distinct users is mandatory, with at
least one owner. The workspace must have no existing AI metering account.

The new browser API admits only propose/approve/deny for one fixed synthetic
probe. It uses the selected workspace cookie and session digest; the database
checks fresh authority, separate owner approval and the worker's one-time
permit. The app and worker secrets are individual Windows DPAPI-protected
files under the current user's LocalAppData. Never upload them or insert them
in .env.local. The launcher releases only the relevant credential to its child
process. This is not general AI chat, a permanent background worker, hosted
provider access, business-record egress or commercial billing.

After deployment, use scripts/ai/aio14i-start-pilot-app.ps1 with
-ApprovePilotApplication. In the selected dedicated workspace, one owner or
administrator proposes a test; a different owner signs in separately and
approves the proposal within three minutes. Run the local worker from a
separate terminal within the 90-second approval window using
scripts/ai/aio14i-run-local-pilot-worker.ps1 -ApproveLocalSyntheticProbe.
The qualified Ollama daemon at 127.0.0.1:11435 must be running with the pinned
model. The worker will not retry an ambiguous outcome. Stop and preserve
the receipt if it reports a reconciliation requirement.

If primary commit occurs but independent verification fails, the installer
leaves HBA restrictions in place and quarantines the new login roles, rather
than blindly dropping the schema or restoring business data.
