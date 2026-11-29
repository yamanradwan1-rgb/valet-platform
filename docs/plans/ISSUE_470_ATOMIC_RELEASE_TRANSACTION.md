# Issue #470 — atomic Rating Feedback RELEASE transaction

Status: release transaction and operator entrypoint implemented, not active. The owner has explicitly
authorized work toward release and merge. Approval is not evidence that a
provider, privacy workflow or production database has been qualified.

The internal transaction primitive preserves the existing disposable TEST stages.
It requires an exact target and revision, verified TLS, non-superuser owner,
PROTECTED boundary, dormant PREPARE grants, an independently qualified admission
verifier, same-XID verification, and the exact existing P2/P5 grants in one
transaction. No migrations, UI, numeric analytics, tenant scope, visit state or
task/dispatch changes are introduced. No runtime grants are performed by default.

The production coordinator authenticates a short-lived, Ed25519-signed
operational receipt from an independently trusted key; it must
bind actual independently verified durable ledger, restore/admission, notice,
privacy operator and deployment evidence to the target and revision. A boolean
environment variable or a fixture callback is not a production verifier. The
coordinator must also attest all login identities and exact migration history,
manage credentials and resolve uncertain commits using an independently durable
release receipt. Existing active/P2/P5-shaped grants are rejected rather than
inferred to be an authorized RELEASE replay.

The production entrypoint is now `node scripts/provision-rating-feedback-role.mjs`
from packages/database with NODE_ENV=production, RATING_FEEDBACK_STAGE=RELEASE
and RATING_FEEDBACK_INSTALLED=P5. It requires a clean exact source SHA,
the independently attested PostgreSQL system identifier, exact migration
history, strict TLS, isolated Option C and privacy operator credentials,
and absolute paths to the signed receipt and separately trusted public key.
The receipt binds all target/revision fields and migration/provider/restore/
notice/operator/backup/drain evidence digests. It authenticates an operational
attestation; it is not a substitute for performing those checks. There is no
qualified production provider or live receipt on this local checkout.
Do not invoke the primitive with an unconditional admission callback.
Existing TEST safety checks remain in place.

## Local qualification (2026-11-29)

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
