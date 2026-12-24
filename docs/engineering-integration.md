# OPSM Engineering — foundation and CAD integration plan

## Foundation

Engineering has its own module navigation and reads the selected workspace's active Design/Engineering projects. It does not duplicate Projects records. The queue shows existing design checklist tasks 2–7, excluding purchasing/material matching, and links to the project. Authorized owners/admins can use the existing production-routing editor. This does not release fabrication. The CSV export contains only company name, project number and project name; it is a local file, not a live CAD link or a controlled drawing revision.

## Future domain model (not implemented)

- Engineering document: stable workspace/project identifier, document number, title, source application and document type, file reference, lifecycle status.
- Revision: immutable revision identity, source version/hash, issue purpose, authors/reviewers, timestamps, superseded relationship and snapshot of published metadata.
- Release: approved set of exact revision IDs, recipient, release purpose and approval evidence; Maker references the released snapshot, never the latest draft by default.
- Finish/material/hardware specifications: stable IDs linked to approved material catalogue items, selections, approval state, substitution history, source document revision and quantities where applicable.
- CAD object mapping: source product, document identity, object identity, units and extraction version; do not assume object IDs are stable across copies.
- Import/sync job: workspace/project, authenticated actor or scoped connector, source revision, idempotency key, validation report, proposed changes, review decision and audit.

All future records must respect workspace authorization, existing project record lifecycles, immutable released revisions, audit and guarded deletion. Historical independent business records must not be cascade-deleted. Define appropriate review, approval, release and archive/restore policies before migration.

## Adapter boundaries

OPSM owns project identities, approved specifications, financial and inventory records, approval decisions and release states. CAD owns geometry and native design relationships. Adapters map native product-specific representations to versioned, product-neutral metadata and component/schedule snapshots, with explicit units and stable document identity. An import calculates a proposed delta and never silently changes estimates, reservations, purchase orders or released work instructions.

- AutoCAD: attributed blocks and linked tables; title block and finish/hardware schedule export, then controlled extraction from structured drawing data.
- Inventor: document properties, model/assembly identifiers and parts lists.
- Fusion: design component and manufacturing metadata; separate design changes from machine instructions.
- Revit: model elements, sheets, families and schedules mapped to the same domain where appropriate. Preserve model-specific data rather than flatten all semantics into a DWG schema.

Adapter transport can be local desktop add-in first or Autodesk cloud automation where supported. Confirm product versions, platform capabilities, licenses, storage, OAuth scopes and data handling before implementing each. Connector access must be scoped, revocable, server-validated and audited; never expose PostgreSQL directly or embed service credentials in templates. An integration account must not bypass user or workspace permissions.

## Implementation gates

1. Engineering foundation: live queue and CSV export.
2. Controlled drawing register, revisions and approvals with workspace-scoped tests.
3. AutoCAD title block mapping using existing customer templates and finish schedule export.
4. Controlled hardware/components/BOM import; review differences against the awarded estimate.
5. Release package, procurement/production impact analysis and change-order proposals.
6. Native AutoCAD adapter; Inventor, Fusion and Revit adapters after their capabilities are verified.

Pilot findings may revise this sequence. Do not enable live connectors, release gates or automated purchase/manufacturing mutations before their end-to-end permissions and concurrency tests pass.
