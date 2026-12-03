# OPOSSUM CORE

## Repository Maintenance Guide

**Product:** OPOSSUM

**Platform:** OPOSSUM CORE

**Acronym:** Optimized Processes & Smart Management

**Category:** AI-Powered Business Operating Ecosystem

**Tagline:** One ecosystem. Infinite possibilities.

**Organization:** Fibonatree

---

## 1. Repository Structure

| Directory | Purpose |
|---|---|
| src/app | Application pages and API routes |
| src/components | Shared and module-specific interfaces |
| src/lib | Business logic and infrastructure |
| src/types | Shared TypeScript definitions |
| database/migrations | Versioned database schema changes |
| database/archive | Historical database source |
| scripts | Development and regression utilities |
| scripts/migration | Data migration utilities |
| tests | Unit tests and SQL regression tests |
| public | Public application assets |
| docs | Technical and maintenance documentation |

## 2. Development Environments

### Primary Local Development

- Application port: 3000
- Database: opossum_dev
- Purpose: Normal application development

### Knowledge Regression Environment

- Address: http://127.0.0.1:3001
- Database: opossum_dev_knowledge_test
- Bundler: Webpack
- Purpose: Isolated Knowledge integration testing

### Database Migration Testing

- Database: opossum_dev_migration_test
- Purpose: Isolated database migration validation

### QNAP Deployment

- Separate deployment environment
- Local development changes must not be deployed automatically

Never execute destructive regression tests against a
primary or deployed business database.

## 3. Database Migration Policy

- Preserve previously installed migrations.
- Do not modify historical migration contents.
- Validate new migrations against an isolated database.
- Establish verified recovery backups before installation.
- Verify historical record integrity after installation.
- Use the established migration runner.
- Never execute incomplete migration files.

Current development baseline: migration 027.

Migration 028 is incomplete and must remain on hold
until implementation and validation are finished.

## 4. Record Lifecycle Policy

Business records should support appropriate transitions:

    Active
      |
    Archived
      |
    Restored or Permanently Deleted

Archiving must preserve business history.

Permanent deletion must be explicitly controlled and
must not cascade-delete independent historical records.

Historical audit information and identity protections
must be maintained where implemented.

## 5. Security Requirements

- Never commit live credentials.
- Keep environment files outside Git tracking.
- Do not include credentials in diagnostic reports.
- Validate workspace authorization on the server.
- Validate session state and applicable role permissions.
- Do not rely solely on interface permission controls.
- Use parameterized database queries.
- Preserve transactional integrity.
- Review staged changes before committing.
- Do not use force-add to bypass credential exclusions.

## 6. Testing Infrastructure

### Static Validation

    node node_modules/typescript/bin/tsc --project tsconfig.json --noEmit --incremental false

### Existing Unit Test Command

    npm.cmd test

The current package test command runs the relationship
unit tests. Registration rate-limit tests are also
present and require separate review before inclusion.

### Database Regression

SQL regression tests are maintained in tests/.

Concurrency, authorization, lifecycle and other
integration scripts are maintained in scripts/.

### Browser Regression

Knowledge browser regression scripts are maintained
in scripts/test-knowledge-browser-*.

Browser regression testing requires an appropriately
configured isolated development environment.

Some regression and recovery scripts depend on exact
fixture states and must not be rerun indiscriminately.

## 7. Historical Development Archives

Historical reports, temporary artifacts and source
backups should be preserved outside the repository.

Windows archive location:

    %USERPROFILE%\Opossum-Development-Archive

Database backup location:

    %USERPROFILE%\Opossum-Database-Backups

Archive manifests preserve original file locations
and SHA-256 checksums.

Archives may contain business information or sensitive
development material. Restrict access accordingly.

## 8. Git Maintenance

- Work on an appropriate development branch.
- Use descriptive commit messages.
- Review Git status before staging.
- Stage files explicitly.
- Preserve unfinished development work.
- Separate completed changes from unfinished migrations.
- Do not commit generated reports, database exports,
  temporary backups or credential files.
- Avoid indiscriminate Git clean or reset commands.

## 9. Docker Maintenance

Docker build contexts must exclude:

- Environment credentials
- Historical backups
- Database exports
- Development diagnostic reports
- Browser test artifacts
- Generated build caches

Docker exclusion changes require deployment validation
before commercial release.

## 10. Development Checkpoint

Repository cleanup initiated December 3, 2026.

- 225 historical files archived.
- Three empty historical directories removed.
- Git and Docker exclusion rules strengthened.
- Initial credential pattern inspection completed.
- Dependency inspection passed.
- Full TypeScript validation passed.

Outstanding development:

- Knowledge creation-draft protection and browser verification.
- Knowledge save-failure recovery.
- Knowledge permission enforcement.
- Knowledge concurrent editing verification.
- Bidirectional module navigation.
- Knowledge record lifecycle.
- Inventory configuration migration 028.
- CORE dashboard integration.
- Finance, People and AI integration.

Outstanding repository verification:

- Comprehensive historical credential scanning.
- Docker build validation.
- Final Git checkpoint review.

---

OPOSSUM CORE

One ecosystem. Infinite possibilities.