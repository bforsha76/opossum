# OPOSSUM INT-OPS.2B.1b — Engineering import command contract

**Candidate only.** This additive migration is not authorized for database installation. Next gates: 080 prerequisite verification on opossum_dev_migration_test, transaction rollback rehearsal of 081, isolated installation and adversarial regression. Nothing is deployed or applied by the file installer.

## Baseline and decisions

Inspected report OPOSSUM-INT-OPS-2B.1a-20261226-054856.txt confirms branch review/allocation-start, commit d4e1be1, migration inventory ends in 080, runner manages a single transaction and rejects standalone BEGIN/COMMIT/ROLLBACK wrappers. SHA-256 of 079 and 080 are guarded by the installer. The primary opossum_dev ledger ends in 079; migration 080 exists in source and must be applied in the isolated test database before 081. The 081 SQL checks both ledger entries and the component view. It does not edit 079, 080 or any legacy object.

Migration creates seven tables (commands, documents, batches, observations, batch observations, revision links, review events), a security-invoker read projection, scoped constraints, append-only and nested-write guards, and command validators. One authenticated command insert yields all related records and a sanitized audit event in the same statement/transaction. BEFORE performs only validation and locking; AFTER creates effects, so ON CONFLICT DO NOTHING cannot leave side effects of a skipped command. Direct owner DDL or a superuser may defeat triggers; role separation and production access policy remain later gates. No table or function is granted to PUBLIC. Existing project/role guard copied conservatively from 079/080: only active owner/admin in an active planning/active unreleased Design project, non-closed-out, via live session matching actor. Unlike the broader proposed architecture this pilot does **not** allow manager/member writes. Reads still require application-enforced scoped authorization; no route is included and no RLS is added to legacy or new tables here. No new user-facing capability until 2C/2D.

The command ledger retains the bounded **redacted** payload so that retries can compare exact validated content. This intentionally duplicates some normalized capture content, not raw source data. It never receives PDF bytes, arbitrary provider response, filesystem path, token or markup text. Input free-text reason/source IDs/layer references are untrusted; API must additionally exclude secrets, prevent injection, and apply body/depth limits before database parsing. The DB validates a fixed-depth schema and byte/item bounds after JSONB parsing. Capture trust class remains unverified-submission; connector claims are not cryptographic attestation. All source limitations stay false (except reported local fingerprint association). Source-level digest is stored as reported and not recomputed without raw evidence. DB digest is SHA256 of UTF-8 PostgreSQL JSONB text (DB-jsonb-v1), distinct from connector canonical raw digest; compare exact stored payload as well, and do not rely on serialization stability across a future engine upgrade without regression. ObservationKey is recomputed using the connector's four-string JSON array encoding.

For all commands send one INSERT at READ COMMITTED with parameterized values (workspace_id,project_id,request_id,kind,actor,session_check,payload) only. Server must derive authorized scope/actor/session. Command_id, timestamp and digest are generated in trigger; session_check is cleared prior to durable insert. A successful replay of identical command by the same actor and scope returns zero rows; after fresh authorization, the service may read the original command receipt by workspace + project + request ID + actor. Different actor/project/kind/payload on same workspace request ID is conflict; return an opaque error. Never return another actor's receipt. New request IDs capture new batches but reuse identical evidence rows. Project lock serializes changes with drawing/component writers. Advisory request lock and unique constraints protect request scope. Submit one command per transaction unless a later tested API specifies a multi-command sequence. Server retry on serialization/deadlock must be bounded and reuse original request ID.

## Capture shape (exact JSON keys)

    {
     provider: "open-pdf-studio",
     sourceContract: "opossum.open-pdf-studio.provenance.v1",
     normalizedSchema: "opossum.engineering-import.redacted.v1",
     sourceFileSha256: 64 lowercase hex,
     byteLength: integer 1..536870912,
     pageCount: integer 1..1000000,
     sourceLimitations: {
      localFileFingerprintReported: true,
      opossumDrawingRevisionVerified: false,
      annotationMembershipInFileVerified: false,
      calibrationVerified: false,
      snapshotIsAtomic: false,
      eligibleForOperationalImport: false
     },
     reportedOverlapCount: integer 0..10000,
     observations: [annotation | schedule]
    }

Annotation fields (ALL required; explicitly null for optional values):
- kind "annotation"; sourceId (annotationId); observationKey; reportedEvidenceDigest (evidenceDigest); classification (existing classification); page (1-based); annotationType (type); layerReference (string or null); quantity (below or null); issues (array of code strings).
- Only measureDistance/measureArea may have measurement-candidate quantity. measureDistance is display-rounded length; measureArea structured-number area. Unresolved measurement requires issue and null quantity. Count requires COUNT_CONTRACT_UNVERIFIED and null quantity; scheduleTable is presentation-only; text annotations are review-markup without markup text. Other types unclassified.
- Do not include raw evidence area/measureText or full untrusted annotation object. The original source value/unit and precision are retained from normalized quantity. Redaction is intentional; unresolved measurement retains issue codes and source identity, not raw unresolved numeric text. No calibration/measurement verification inferred.

Quantity (all keys):

    { kind: "length"|"area", sourceValue: number, sourceUnit: string,
      normalizedValue: number, normalizedUnit: "mm"|"m²",
      precision: "display-rounded"|"structured-number",
      displayDecimals: integer 0..15 for display-rounded, otherwise null }

Map source.value/source.unit and normalized.value/normalized.unit, never invent units. Preserve JSON decimal tokens; pilot rejects nonzero magnitude below 1e-15 or above 1e15, nonpositive annotation measurements, invalid unit or mismatched conversion (relative tolerance 1e-12 for floating conversion). This is validation, not an engineering guarantee or precision claim. Schedule aggregate values may be zero; always structured-number.

Schedule fields (ALL required):
- kind "schedule"; sourceId (scheduleId); observationKey; reportedEvidenceDigest; classification "schedule-observation"; includedElementCount; totals; groups.
- totals is a list (up to two distinct keys) mapped from numericObservations; each entry is {key:"length"|"area", status:"unlinked-observation"|"unresolved"|"not-applicable", quantity:quantity|null, issue:string|null}. Unlinked observation requires numeric quantity, unresolved requires null quantity and code, not-applicable requires both null.
- groups is array of {includedElementCount, totals} mapped from schedule groups; group names, schedule names and excluded arbitrary numeric columns intentionally omitted. Group array ordering preserved. Counts are diagnostics, never material quantities. No sum, merge, or cross-schedule promotion.
- limits: 8 MiB DB JSONB text per command; 1 MiB per observation; 10,000 annotations, 100 schedules, 1,000 groups total; IDs <=256 bytes (not chars). Whole capture rejected if limits exceeded. No truncation.
- Keys recomputed exactly as Node crypto.createHash("sha256").update(JSON.stringify([sourceContract,kind,sourceFileSha256,sourceId]),"utf8").digest("hex"). Digest from connector is an unverified source observation, not a trust claim.

## Association and review

associate payload: {documentId, drawingEventId, expectedAssociationNo, reason}; IDs lowercase UUID. Expected sequence starts 0, increments on each association. The selected current, nonarchived register/revise event must match the document's project and exact SHA-256. Multiple candidate drawings require explicit user choice. Association appends instead of replacing history. No automatic remap.

review payload: {batchId,expectedEventNo,decision,reason,expectedAssociationId}. Association ID is mandatory only for acknowledge, null otherwise. Expected event sequence starts zero. start from pending/restored, reject from pending/in review/restored, acknowledge from in review only with explicit current hash-linked association and no competing evidence version, archive from acknowledged/rejected, restore from archived (returns pending). Reasons 1..500 UTF-8 bytes, no control chars. Acknowledgement means **informational evidence reviewed**, not verification of any measurement, scale, physical count or annotation membership. It references the exact association; projection exposes staleness when association/revision changes and a separate current conflict flag. To review again after acknowledgement, archive and restore. Conflicts are retained, not overwritten; the conservative pilot provides rejection, not a physical-quantity conflict adjudication or item-level calibration/approval workflow. Observation-level findings and genuine acceptance can be designed later as additional versioned commands. Eligible_for_operational_import is always false. All records remain immutable, and no component, estimate, inventory, production or drawing data is changed by these commands.

## Mandatory isolated verification plan

- Compare full migration history against repository and check 080 component tables and view. Run guarded runner --migration-test --dry-run only after verifying the isolated target (never primary). Confirm 081 ledger and objects absent after rollback; only then controlled isolated install.
- Test on synthetic active Design workspace/project/owner/admin and a saved drawing metadata fingerprint. Repeat with missing/revoked/expired session, mis-scoped actor, viewer/member/manager, suspended membership, closed/inactive/released project, cross-project/tenant IDs, same request reused with different actor or payload. Test auth before retry and no scope disclosure.
- Capture one length, area, count, schedule; verify server hashes match a JS fixture key, exact payload retained, counts, one audit and no operational side effects; check same request no new receipt, new request identical evidence reuse, changed digest/payload creates version/current conflict. Repeated/different file and project scopes must be separate. Reject invalid units, range, conversion, malformed types, duplicate key, false trust escalation, extra keys, bad page, oversized payload, wrong count classification, schedule aggregate as physical quantity.
- Associate wrong hash, non-current/archived event or foreign project; verify correct link, sequence race and stale view after drawing revise/reassociate. Test invalid review transitions, conflict block, exact association acknowledgement, staleness, archive/restore. Source measurements remain unverified; no approval or promotion route.
- Concurrent same request and different requests on the same file/key; no duplicate versions, no partial receipts, all audit changes atomic, unique plus FK protect membership. Simulate invalid second observation and audit/statement failure, multi-command INSERT, ON CONFLICT DO NOTHING. Attempt direct child INSERT/UPDATE/DELETE/TRUNCATE; test trigger and permission guard. Attempt malformed or duplicate request without leaking other project info. No primary database writes.
- Existing component/drawing regressions and the 107 connector regressions must remain green. Check query plans and retained-size overhead before commercial rollout.

No PostgreSQL binary is available in the assistant workspace; SQL has not yet been parsed/executed by PostgreSQL. Installer checks do not certify migration SQL. All SQL runtime checks belong to the isolated gate above.
