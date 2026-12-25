# OPOSSUM CORE
## P3-B Engineering Drawing Register — Deployment Closeout

**Date:** 2026-12-25

**Milestone:** P3-B.6.7

**Branch:** review/allocation-start

**Deployment target:** opossum_dev

**Status:** Controlled development deployment complete; documented testing follow-up remains.

## 1. Executive Summary

The Engineering Drawing Register was implemented, integrated,
tested and deployed to the primary OPOSSUM development database.

Migration 079 was permanently applied following a successful
transactional rehearsal and verified backup restoration.

An existing Inventory page-level authentication inconsistency
was identified during deployment verification and corrected
using the established workspace authorization infrastructure.

## 2. Implementation Scope

- Engineering Drawing Register.
- Drawing and revision workflows.
- Engineering module integration.
- Project Workspace integration.
- Drawing event history.
- Server-side workspace authorization.
- Inventory authentication hardening.
- Engineering API and interface verification scripts.

## 3. Deployment Evidence

| Verification | Result |
|---|---|
| P3-B.5 integrated verification | PASS — reported |
| Primary database backup | PASS |
| Backup checksum verification | PASS |
| Isolated restoration | PASS |
| Primary migration rehearsal | PASS |
| Migration 079 deployment | PASS |
| Existing migration history | Preserved |
| Production build | PASS |
| Compiled engineering routes | Verified |
| Inventory authentication regression | PASS |
| Unauthenticated page checks | 4 of 4 passed |
| Unauthenticated API GET checks | 5 of 5 returned HTTP 401 |
| Manual authenticated verification | PASS — reported |
| Existing record integrity | PASS |
| GitHub synchronization | PASS |

## 4. Database Integrity

Migration: 079_engineering_drawings.sql

SHA-256:

6177819953554CA52C4C6D7279B90B3F5EA1887B275B4CF53D3829E507F8B570

Post-deployment comparison:

- Existing tables compared: 95.
- Tables requiring record integrity review: 0.
- Previous migration history preserved.
- Existing table inventory preserved.
- One new table verified against the migration test database.

New table:

public.engineering_drawing_events

| Object | Quantity |
|---|---:|
| Columns | 14 |
| Constraints | 12 |
| Indexes | 5 |
| Custom triggers | 2 |
| Records at integrity audit | 0 |

Database role restrictions were preserved.
No superuser, database creation, role creation or row-level
security bypass privileges were granted to opossum_dev_user.

## 5. Authentication Hardening

The Inventory route previously lacked the page-level
authentication boundary observed in the Engineering
and Projects routes.

A protected server-side layout was introduced at:

src/app/inventory/layout.tsx

The layout uses the existing requireCurrentWorkspace
authorization function.

Regression testing verified that unauthenticated browser
navigation to CORE, Engineering, Projects and Inventory
redirects to the login page.

Five tested API GET requests returned HTTP 401.

This evidence does not independently certify every write
operation, cross-workspace authorization scenario or
browser-local data protection condition.

## 6. Recovery Resources

Verified backup:

%USERPROFILE%/Opossum-Backups/opossum_dev_pre_079_2026-12-25T07-45-53-449Z.dump

Associated resources:

- Backup archive manifest.
- SHA-256 checksum file.
- Isolated opossum_dev_restore_079 recovery database.

Retain recovery resources until an appropriate retention
and disposal decision is made.

## 7. Version Control

Engineering implementation commit:

11aa915001f2e6b08f57597d99c1a17482c1b48b

Inventory authentication hardening commit:

dad3a0d0fd0a26beb7598b119e53bc396c7caf57

Both implementation commits were synchronized with
origin/review/allocation-start before this closeout.

The unrelated OPSM_P0_Verification_Closeout.md document
was intentionally excluded.

## 8. Outstanding Follow-Up

- Investigate the unsuccessful automated authenticated
  navigation test. Manual authenticated verification
  passed, but the automated failure was not conclusively
  diagnosed.
- Record explicit logout and browser-session transition
  verification if not already completed.
- Continue comprehensive authorization, workspace
  isolation and write-operation regression coverage.
- Review separation of database owner, migration and
  application runtime privileges before commercial release.

## 9. Closeout Decision

P3-B controlled development deployment is complete.

The Engineering Drawing Register is operational in the
primary OPOSSUM development environment.

The existing record comparison detected no discrepancies
across the 95 examined tables.

The milestone is closed with the documented testing
follow-up retained. This closeout is not a commercial
production-readiness certification.
