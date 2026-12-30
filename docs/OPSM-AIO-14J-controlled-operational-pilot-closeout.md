# AIO.14J - Controlled operational pilot and closeout

## Accepted outcome

On 2026-12-29 the controlled primary pilot completed its first live local
inference transaction with real independent human authorization. An active
administrator proposed the fixed synthetic probe and a different active
owner approved it using separate authenticated sessions. The restricted
worker executed a single permitted Ollama inference and settled the usage
receipt. The subsequent read-only audit and administrative closeout passed.

| Evidence | Verified result |
| --- | --- |
| Model | qwen2.5-coder:7b, pinned local Ollama endpoint |
| Usage | 62 input tokens, 2 output tokens |
| Accounting | One request, one attempt, three durable events |
| Event sequence | reserved, inflight, settled |
| Provider charge | Zero USD microunits, no held amount |
| Unsettled attempts | Zero |
| Primary/isolated ordinary migrations | 088, 86 applied |
| Operational runtime | Separately recorded candidate 091 |
| Closeout | Pilot lane disabled; all three runtime roles NOLOGIN |
| Preservation | Accounting history, runtime role identities, restrictive HBA and recovery backup retained |

The deployment receipt's candidate fingerprint was
`97ee022bf82a1e1018af3267d7bff3ce984d2e48c4c06669967cf83d89754c00`.
The reviewed post-closeout audit report SHA-256 is
`2172c49c0345167423af49e888fdddabc8db64b288b8b12176bb813422421136`.
Raw local receipts, session identifiers, workspace/probe identifiers, backup
archives, credential files and environment configuration are not committed.

## Scope and security boundary

The primary deployment and closeout retained the ordinary migration
history. Candidates 089, 090 and 091 remain outside the active migrations
directory. Candidate 091 is recorded separately in the primary operational
deployment receipt; its presence in source is not authorization to run it
elsewhere. The executor and application/worker runtime identities remain
installed but cannot log in. The closed credential directory is retained
locally, not in Git. The original application origin was restored, and the
application was stopped at closeout. The restrictive role-specific HBA
records were intentionally retained rather than broadened.

The live probe used only fixed synthetic input, no arbitrary user prompts,
business records, hosted-provider dispatch, general AI activation or
commercial billing. A zero provider charge is not a claim of zero hardware,
electricity or operating cost. The one-shot pilot is now closed; no further
worker execution or pilot reactivation is authorized by this checkpoint.

## Observed integration limitations and follow-up

- A dashboard can display a fallback workspace when the session-bound
  selection cookie is absent. The pilot correctly rejected this condition.
  The existing authenticated workspace selection API established the explicit
  binding; no cookie was manufactured and no role was elevated. The normal
  single-workspace selection experience should be improved and independently
  regression-tested before broader activation.
- Password recovery email delivery did not work during the pilot. A local
  authorized use of the existing one-time recovery service restored account
  access without sending email. Production recovery delivery still requires
  separate remediation and verification.
- The authentication origin had to match the local loopback application URL
  during the pilot. The original configured origin was restored at closeout.
- Windows HBA replacement required an explicit backup filename rather than
  a null backup-path argument. Forward and reverse disposable replacement,
  ACL preservation and exact HBA bytes were verified before deployment.

The AIO.14K checkpoint preserves the reviewed AIO.14E-G, 14H, 14I and
14J sources. It is a source/documentation checkpoint only, not a new primary
migration or production launch. Further activation, security regression,
and commercialization require explicit subsequent review.
