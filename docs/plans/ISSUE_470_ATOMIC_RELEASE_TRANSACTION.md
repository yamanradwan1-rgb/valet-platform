# Issue #470 — atomic Rating Feedback RELEASE transaction

Status: narrowed owner-authorized implementation, not a deployment receipt.
The owner explicitly removed the additional comment deletion/recovery system
from this delivery on 2026-11-29. This supersedes the external ledger/restore
implementation requirement for this delivery only. Existing SQL privacy
controls, notice/version authorization, retention, immutability, tenant scope
and raw-comment ACLs remain unchanged. No independently durable disposition
history or anti-resurrection guarantee across restored backups is claimed.

The internal transaction primitive preserves the existing disposable TEST stages.
It requires an exact target and revision, verified TLS, non-superuser owner,
PROTECTED boundary, dormant PREPARE grants, explicit operator approval,
exact migration history, same-XID verification, and the existing P2/P5 grants in one
transaction. No migrations, UI, numeric analytics, tenant scope, visit state or
task/dispatch changes are introduced. No runtime grants are performed by default.

The coordinator requires an explicit trusted migration-operator approval and
verifies the exact target and history. It does not require a new S3 provider,
signed external receipt, or restore subsystem. It rejects existing active
P2/P5-shaped grants rather than treating them as authorized RELEASE replays.
An uncertain commit must be reconciled by an operator before retrying.
The release command does not approve a notice or change a guest's privacy
settings. Publishing an applicable notice and using the existing scoped
notice-approval routine are separate operations. Restoring an older backup
can resurrect disposed comments; operators must keep restored databases out
of traffic until that risk is resolved. No live production or legal readiness
is implied by implementation or CI.

The production entrypoint is now `node scripts/provision-rating-feedback-role.mjs`
from packages/database with NODE_ENV=production, RATING_FEEDBACK_STAGE=RELEASE
and RATING_FEEDBACK_INSTALLED=P5, RATING_FEEDBACK_RELEASE_APPROVED=1.
It requires a clean exact source SHA,
the independently attested PostgreSQL system identifier, exact migration
history, strict TLS, isolated Option C and privacy operator credentials.
Use RATING_FEEDBACK_ATTESTED_DATABASE, RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER,
RATING_FEEDBACK_RELEASE_REVISION and the existing provisioning database URLs.
Retain the Option C cutover and worker-drain prerequisites.
Do not invoke the primitive with an unconditional admission callback.
Existing TEST safety checks remain in place.

## Earlier local qualification of the internal transaction (2026-11-29)

- Base: `02688840cb8acf747cb04231aaf27a2296713686`.
- Tested transaction file SHA-256 (local bytes):
  `dfec5a0fcf741692a94c8a815c547b12c3e3d71e113cb0c3e126632f84e0f598`.
- Six focused Node test files: 21/21 passed, including the existing disposable
  contract and four new release-transaction cases. No full CI result claimed.
- Fresh independently owned PG17 fixture: 157/157 migration checksums,
  existing PREPARE and Option C cutover passed. Strict TLS, admission denial,
  rollback after a missing second operator credential, exact atomic grants,
  runtime phase helper, raw comment SELECT denial, and refusal of ambiguous
  active-grant replay passed. Fixture removed and cleanup verified.
- Two earlier fixture runs halted before grant execution (certificate staging,
  then TLS hostname validation); both cleaned up. The final run used a fresh
  synthetic certificate with matching loopback SAN and strict verification.
- This used synthetic admission evidence solely inside a disposable fixture.
  It is not a production provider, notice, legal, restore or deployment proof.
