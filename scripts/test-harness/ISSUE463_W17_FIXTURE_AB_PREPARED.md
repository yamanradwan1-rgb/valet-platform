# Issue #463 / #467 — W17 isolated fixture setup A/B (prepared; no completed A/B receipt)

**Scope:** quantify the *migration-only* feature difference in repeated
ShiftTestContext fixture setup, separately from CI runner contention,
authorization checks, and MA-11 P5 reader latency. No Gate B acceptance claim
follows from this static setup alone.

## Sources proven before any database access

| Arm | Exact committed source | Official migrations |
| --- | --- | ---: |
| A / baseline | `cc507a5b25779e12934a3ead846ceb2c8ddff16b` | 155 |
| B / current | `410650bedcd68d7f86d6290a5cd0e2c8fd73076a` | 157 |

The **only** modifications within `packages/database/prisma/migrations/`
between A and B are *new*, forward-only P2 and P5 SQL directories
`20261127000100_issue463_guest_rating_comments_p2` and
`20261127000200_issue463_management_feedback_reader_p5`.
Original 155 migration files are identical at both SHAs. The exact
`ShiftTestContext`, `run-migrate-deploy.mjs`,
`provision-runtime-role.mjs`, `prisma.config.ts`,
`packages/database/package.json`, and `pnpm-workspace.yaml` do not differ.
`node scripts/test-harness/issue463-w17-fixture-ab.mjs --preflight`
independently fails closed if any of these facts change.

An imported helper, `option-c-staff-session-lock-verification.mjs`, **does**
differ between those SHAs. Consequently, running entire historical snapshots
would confound migration cost with changed provisioning implementation.
The A/B runner holds **all executable code** at current `410650be` and
selects only the verified baseline/current official migrations in separate
temporary source snapshots. It compares exactly 155 vs 157 migrations under
the same current official setup and provisioning code.

## Controlled procedure (two incomplete executions; next run needs fresh approval)

1. Start **one** fresh W9-style owner-attested, loopback-only,
   memory/CPU-bounded, tmpfs PostgreSQL 17 container on the pinned image.
   Attest its unique container owner, image, health, port, version and
   PostgreSQL system identifier. The container gets a fresh random prefix.
2. Once per container, execute the **unchanged**
   `bootstrapExactCiRoles` function in
   `issue463-w9-proof-bootstrap.mjs`: same fixed CI roles, login constraints,
   privileged-role separation, `valet` CREATEDB/CREATEROLE migrator and
   reviewed shared P2/P5 owner grants. The bootstrap superuser loses LOGIN.
   No old/new arm gets a different role graph. No extra runtime grants.
3. Materialize two transient source snapshots of current `410650be`
   through `git archive` and `tar`; use installed pinned dependency links.
   For arm A, replace **only the transient migration directory** with an
   independently archived, byte-for-byte historical 155-migration directory
   from `cc507a5b`; arm B retains 157 from `410650be`. All actual Git
   sources, historical migrations and official Prisma commands remain intact.
   The official Prisma CLI reads the archived SQL and identical current config.
4. Perform **A, B, A, B, A, B, A, B** sequentially on this one owned
   PostgreSQL instance, making a fresh uniquely named database and runtime
   role every time. Match the official `ShiftTestContext` sequence:
   `CREATE DATABASE` → `pnpm --filter @valet/database migrate:deploy`
   → `pnpm --filter @valet/database exec node scripts/provision-s04-proof-key.mjs`
   → `pnpm --filter @valet/database runtime:provision`
   → close/drop owned database and role. The management Writer identity is
   separate and comes from the same cluster bootstrap in both arms.
   The additional explicit S04 key operation is the **existing official
   prerequisite**, invoked implicitly by the CI child hook for
   `ShiftTestContext` and explicitly by the official P7/E2E setup.
   Both arms use the same per-fixture key environment and step ordering.
   Both S04 key install and runtime grants are included in the same measured
   `provision` phase.
5. Measure each of the four phases with a monotonic clock. After migration,
   verify all 155/157 actual `_prisma_migrations` rows against the SHA-256
   hashes of the corresponding archived **official** `migration.sql` bytes.
   Failed validation aborts; every created database and its role are removed,
   then the container removal must be independently attested.
6. Print only sanitized per-run phase timings, per-arm medians and paired deltas,
   source SHAs, PostgreSQL image/system identity, migration counts and verified
   teardown receipt. Subprocess SQL, stderr and credentials are never printed.

Execution is **blocked** unless Prime explicitly supplies
`ISSUE463_W17_AB_DISPOSABLE=PRIME_AUTHORIZED_OWNED_PG17` plus
`ISSUE463_W17_AB_EXPECTED_RUNNER=<exact clean runner HEAD>` after P7.
An inherited DB URL, CI environment, Docker override, unexpected repository
state or source mismatch fails before touching a database.

The experiment attributes the incremental A/B setup change under an identical
cluster and setup implementation. It does **not** claim to reproduce a
particular loaded GitHub-hosted runner, actual CI suite scheduling, or warm
versus cold P5 *read* latency. Later authorized execution still must validate
local PNPM/Prisma snapshot resolution; this is a prepared, source-checked
procedure, **not a dry-run of its database operations**.

## Existing official Race evidence (independently retrieved, Nov 28)

Authenticated GitHub job-log connector returned decoded archived output for:

- Main baseline: CI run
  [45729785587](https://github.com/yamanradwan1-rgb/valet-platform/actions/runs/45729785587),
  Race job `139608632273`, 833,563 characters.
- Issue463 candidate: CI run
  [46057298724](https://github.com/yamanradwan1-rgb/valet-platform/actions/runs/46057298724),
  Race job `140702928370`, 761,178 characters; cancelled.

Parsed **complete per-trace** `[pg-fixture-timing]` groups:

| Stage | Baseline 123 traces median | Candidate 103 traces median |
| --- | ---: | ---: |
| Create | 38.9 ms | 62.3 ms |
| Migrate | 2,852.1 ms | 4,605.1 ms |
| Provision | 1,540.8 ms | 2,001.7 ms |
| Teardown | 67.45 ms | 232.15 ms |
| Create + migrate + provision, median of **paired traces** | 4,543.9 ms | 6,914.5 ms |

Stage sums across overlapping file workers: baseline migrate **353,381 ms**
and provision **211,329 ms**; candidate migrate **496,398 ms** and
provision **236,136 ms**. The sums are neither CI wall time nor
recoverable savings. Main Race completed its test step in **22m33s**, while
candidate Race ran **29m36s** before cancellation; Standard independently
grew from **23m25s** to **28m48s**.

**Causality:** neither "Issue463 introduced zero Race overhead" nor
"the extra migrations caused the Race cancellation" is established.
The candidate has fewer completed fixture traces, and *all four* stage medians
are higher, including create/teardown stages unrelated to P2/P5 SQL content.
Runner contention, DB load, parallel fixture setup, CI environment and
feature costs remain confounded. Source-only A/B above can isolate the direct
addition of two official migrations; multiple runs and cross-run variance
still matter.

### Official full log retrieval (without printing credentials)

The connected Windows host currently has no `gh` command in PATH or the
standard GitHub CLI installation directory. With an already authenticated
GitHub CLI, the precise read-only commands are:

```text
gh run view 45729785587 --repo yamanradwan1-rgb/valet-platform --job 139608632273 --log
gh run view 46057298724 --repo yamanradwan1-rgb/valet-platform --job 140702928370 --log
```

GitHub REST's exact job-log endpoint is
`GET /repos/yamanradwan1-rgb/valet-platform/actions/jobs/{job_id}/logs`;
it redirects to the archived UTF-8 log. The connected GitHub action
`fetch_workflow_job_logs` follows the redirect without CLI installation.
Redirect output to an access-controlled transient file or parse it in
memory. **Never paste complete raw CI logs, GH auth status or tokens.**
Only emit allowlisted fixture timing numbers and verified file-level counts.

## #467 — coverage-preserving sharding is a separate controlled experiment

At the reviewed candidate, the classifier assigns **298 Race** and
**209 Standard** API test files. Race uses two Vitest file workers with a
PostgreSQL budget of 76 admitted connections out of 77 available, leaving
headroom **1**; adding more Race workers on that same server is unsupported.

For a future CI-only proposal, start with **four independent Race shards and
two Standard shards**, each with its own **attested ephemeral PG17** service,
run owner/lease, role bootstrap and resource envelope. Keep the original
project ownership and preflight protections, including Issue414 P23,
Issue215/309 and private-target contracts. Use deterministic, duration-aware
test-file assignment or an explicit verified Vitest shard partition. Before
and after each proposed CI change, assert that the disjoint union of actual
collected test IDs matches the unsharded approved inventory (no omissions,
overlap, broadened grants, skipped tests, disabled tests or weakened
assertions). Required status aggregation must fail closed on any missing,
failed, cancelled or incomplete shard. Measure actual critical-path wall
time, runner minutes, costs and failures across multiple runs.

The #467 8–12 minute pipeline objective is **provisional**, not a benchmark
or permission to relax the existing 30-minute test timeout.

## Separate MA-11 nested SQL plan proposal (after authorization only)

Earlier MA-11 real 9-argument function `EXPLAIN` displayed only the outer
PL/pgSQL `Result` node; mirrored SQL was **diagnostic**, not definitive
about the production nested SQL. A dedicated synthetic-data experiment can
use `auto_explain` in an **owned** PostgreSQL 17 container:

- Verify the pinned image includes `auto_explain`. Arrange
  `shared_preload_libraries=auto_explain` only on the disposable server.
  Default nested logging to **disabled** during migrations, role creation
  and fixture provisioning (which may contain generated role passwords).
- After setup, activate nested `auto_explain.log_analyze=on`,
  `log_buffers=on`, `log_nested_statements=on`,
  `log_format=json`, and `log_parameter_max_length=0` only for the
  bounded synthetic 9-arg P5 call. Any configuration requiring SUSET
  authority must be applied by the *owned container administrator* through
  an audited server configuration reload, not by granting superuser or
  broad privileges to the runtime role.
- Disable logging again before running any credential-bearing operations.
  Read **only this container's** bounded, authorized log span into a
  protected in-memory parser; export structural nodes, loops, rows, buffers,
  temp I/O and durations. Discard SQL text, parameters, comments and raw
  log bytes. Fail closed on unavailable extension or nonzero parameter
  logging. Verify container cleanup.
- Compare the *actual nested statements* with the equivalent diagnostic
  mirror, warm/cold synthetic loads, precise 31-day cohort and previously
  approved authorization/race checks. Keep the MA-11 Master Plan v1.3
  browser-rendering and lock-timing requirements separate and open.

No `auto_explain`, new runtime grants, container, database or logging
configuration was started or modified during preparation.

## 2026-11-28 — failed first execution and source-only diagnostic correction

Prime explicitly authorized one isolated Docker/PG A/B execution on exact
runner commit `956ec47c01e98868be6645b3d36175915a8d7883`.
That execution exited **1**, without an `W17_AB_FINAL` receipt or
per-arm measurements; the previous error handler output only
`W17_AB_FAILED: source, fixture, execution or cleanup invariant.`.
The worktree remained clean, the temporary scratch directory was absent
and no container matching the reviewed W9 ownership/purpose label remained.
**Neither the failing stage nor the underlying cause was observed.** Do not
interpret the attempt as positive or negative A/B performance evidence.

The next local correction is *test-only, diagnostics-only*. It retains the
exact migration inventory, roles, official child commands, gated
owner-approved Docker preflight, same per-fixture teardown and fail-closed
history verification:

- `issue463-w17-fixture-ab-diagnostics.mjs` restricts failure output to
  **allowlisted stage**, `baseline155`/`current157` arm,
  fixture index 1–8, structural class (`CHILD_EXIT`, `CHILD_TIMEOUT`,
  `CHILD_OUTPUT_LIMIT`, approved OS code, approved 5-character SQLSTATE,
  or `INVARIANT`), numeric subprocess exit code 0–255 and explicit
  container/scratch cleanup outcome. Completed fixture receipts expose only
  arm, index and migration count. Raw thrown messages, stacks, SQL, environment,
  command arguments, stdout, stderr, credentials and URLs are **never logged**.
- `issue463-w17-fixture-ab-source-probe.mjs` is a separate,
  **no Docker/no PG** static probe. It uses the same snapshot function,
  checks exact 155/157 directory and bytes, executes both Git archives,
  extracts through the local Windows `tar`, creates original dependency
  junctions, resolves `pg`/`prisma` from each snapshot, and runs
  `pnpm --filter @valet/database exec node --check` against the actual
  migrate/provision source in each snapshot. It never invokes the migration
  or provisioning executable. Successful run is reproducible via:

  ```text
  node scripts/test-harness/issue463-w17-fixture-ab-source-probe.mjs
  ```

  Static result: **PASS on both arms, 155/157**, scratch removed, Docker/DB
  untouched. That excludes basic Git archive/tar extraction, junction,
  dependency-resolution and PNPM workspace *source-check* failures as
  immediate explanations; it does **not** establish why the guarded
  integration run failed, nor prove actual Prisma SQL execution.
- Unit tests in `issue463-w17-fixture-ab-diagnostics.test.mjs` prove
  constrained stages, arm/index bounds, subprocess code classification and
  redaction of deliberately injected secret-bearing errors. The no-gate
  runner returns a structural `source_preflight` failure **before**
  starting Docker or PostgreSQL, as required.

Upon next explicit exclusive PG authorization, **only the exact reviewed
committed runner** may execute. Capture `W17_AB_FINAL` if successful or
`W17_AB_FAILURE` if unsuccessful, with structural stage/arm/index and
cleanup outcome; no assertions about migration overhead until an actual
complete A/B receipt is obtained.

## 2026-11-28 — second controlled attempt and S04 proof-key prerequisite

Prime's second exclusive window authorized the exact diagnostic runner at
`55d7e5ce954cb210b316740dca8cab750b6fbc1c`. It executed once and
reported:

```json
{"result":"FAIL","stage":"fixture_provision","arm":"baseline155","index":1,"code":"CHILD_EXIT","exitCode":1,"cleanup":{"container":"VERIFIED","scratch":"VERIFIED"},"completed":[]}
```

The runner passed initial baseline database creation, 155 official migration
deploy and independent Prisma checksum verification; the **first**
`runtime:provision` child exited 1. Prime received the receipt and Docker/PG
window release. No A/B pair or candidate timing was recorded; no performance
causality can be concluded. Original child stderr was intentionally suppressed.

Exact source review identified a **deterministic missing prerequisite in the
W17 runner**, consistent with (but not independently proving the sole cause
of) that child failure:

- `packages/database/scripts/provision-runtime-role.mjs` calls
  `provisionS04RuntimePrivileges` which requires **exactly one**
  `s04_quota_guard.proof_key` row, otherwise aborts its transaction.
  The original S04 quota migration
  `20261115016200_issue416_s04_signed_quota_guard` is already among the
  baseline 155. The official S04 installer, runtime S04 verification,
  runtime provisioner and CI child-hook source are unchanged between the
  pinned baseline/candidate revisions; this is a missing W17 fixture step,
  **not** an Issue #463 P2/P5 schema requirement.
- `apps/api/test/shift-test-context.ts` directly calls migrate then
  `runtime:provision`. The API CI child hook in
  `scripts/test-harness/child-postgres-hook.mjs` calls
  `prepareCiManagementWriter`, which installs the official S04 proof key
  within the CI runtime child when the approved CI flags are present.
- The isolated W17 env intentionally excludes `GITHUB_ACTIONS`,
  `GITHUB_JOB` and the CI child hook. Therefore that implicit CI prehook
  could not install the key. The W17 runner previously generated a suitable
  random `ANTI_ABUSE_SQL_PROOF_SECRET_B64URL` but never invoked its
  provisioner. Creating the proof key must **not** be replaced with grants,
  table writes or disabled fail-closed checks.
- `.github/workflows/ci.yml` E2E setup and
  `apps/api/tools/issue463-browser-proof-bootstrap.mjs` P7 call
  `provision-s04-proof-key.mjs` explicitly after migrations and before
  ordinary runtime provisioning. The same official command is now inserted
  in **both** A/B arms, using exactly the env generated for that fixture.
  Missing/invalid prerequisite inputs or child failure are isolated as
  `fixture_s04_proof_key` with bounded structural diagnostics.

The key-insertion command is an extra pnpm subprocess relative to CI's
*in-process* child hook. The entire official-equivalent prerequisite cost
is included in `ms.provision`, and the command is identical on both arms.
Consequently measured A/B paired differences can isolate **migration-set
changes under this fixed implementation**, but absolute provision phase times
must **not** be claimed identical to GitHub CI phase timings. The helper
`issue463-w17-fixture-ab-provision.mjs` has lightweight no-DB tests that
verify exact command order, same environment, both arms, fail-closed
short-circuit and the new diagnostic stage. No Docker/PG execution was used
for this correction; another exclusive window and independently reviewed
clean commit are required.

## 2026-11-28 — third controlled attempt; bounded partial receipt correction

One Prime-authorized execution on exact clean `2ca1f982f3a733dffe6a46c2dcc02d09e2e76aa8`
exited **1**. Six fully successful alternating fixtures (three complete
A/B pairs) finished official 155/157 migrations, checksum verification,
S04+runtime provisioning, and teardown. The seventh fixture, baseline155,
failed teardown with SQLSTATE `42501`; eighth never started. Exact failure:
`stage=fixture_teardown arm=baseline155 index=7 code=SQLSTATE_42501`.
Both owned container and transient scratch cleanup were independently
VERIFIED, and the Docker/PG window was released. No final A/B statistics
were emitted by this earlier runner. **No numeric timings from that attempt
can be reconstructed or claimed**.

This source-only follow-up introduces:

- Separate fail-closed teardown stages for control connection, DB owner and
  control-principal identity, `fixture_teardown_drop_db`, runtime role
  identity, `fixture_teardown_drop_role`, and disconnection. Previous broad
  `fixture_teardown` is retained for other nonclassified failures. The
  original 42501 SQLSTATE survives cleanup; neither DROP is skipped silently.
- A strict `PARTIAL_NOT_PASS` failure-only receipt holding all four
  **numeric** phase timings for each fixture in **completed sequential A/B
  pairs**. Exploratory per-arm medians and paired deltas are labeled
  `acceptanceEligible=false`, with `expectedPairs=4`. An unpaired
  successful fixture is explicitly excluded. No raw child logs, credentials,
  SQL, comments or private payload ever appear in the receipt.
- A separate source-only analyzer for future nested `auto_explain` JSON
  that retains only numeric rows, loops, time and shared/temp buffers plus
  enumerated node types; always reports provenance unverified and Gate B
  acceptance false. Its one-first-call versus 36-warm-pair helper does not
  falsely treat a single fresh call as a meaningful p95 tail measurement.

**Exact evidence for the teardown hypothesis:** earlier W9 disposable
PostgreSQL proof file `issue463-w9-concurrent-evidence/w9-46f6d572c016-db-lanes.json`
records `error: permission denied to terminate process`. PostgreSQL 17's
official [DROP DATABASE reference](https://www.postgresql.org/docs/17/sql-dropdatabase.html)
documents that `WITH (FORCE)` can terminate only connections for which the
caller has `pg_terminate_backend` permission; it fails if other connections
remain. This is a **plausible existing teardown failure class**, not proof
that index7 failed specifically at database DROP, nor proof of Issue463
feature-specific cost. The new substage is needed for that attribution.

**Proposed minimal safe remediation (not implemented without actual stage
evidence):** retain independent owner-created DB name, `valet` principal,
owner and role identity guards; close all known harness-owned client pools
before removal. If a subsequent owned disposable run shows
`fixture_teardown_drop_db=42501`, inspect only bounded
`pg_stat_activity` role/backend-type counts for the exact owned DB. One may
retry a plain non-FORCE DROP after bounded waits for verified own client
sessions to exit, or selectively terminate **only** attested harness-owned
sessions when existing PostgreSQL privileges permit. Unknown, privileged or
unidentifiable backends MUST fail closed. No `pg_signal_backend` grant,
superuser escalation, extra role membership, broad cancellation, silent
FORCE retry, or removal of another database is authorized. If the substage
instead identifies `fixture_teardown_drop_role`, investigate exact role
membership and owned object dependencies separately; do not misdiagnose it
as a connection-termination issue.

Source-only fixture diagnostics, partial timing contract and nested analysis
unit tests passed; **no new DB/Docker tests have been executed**. The
next actual execution requires Prime's separate exclusive window and a
reviewed clean runner commit.

## 2026-11-28 — MA-11 actual query proof prepared (SOURCE ONLY)

The controlled fixture A/B on reviewed `cd420cac8a157578bf99e79e73f8d890eb89cbc4`
later completed **8/8**, `W17_AB_FINAL`, exit 0, all cleanups verified.
Four paired setup deltas (candidate minus baseline) were
`[-8202.4, +1469.1, +2829.3, +771.9]` ms, paired median `+1120.5` ms.
This is **migration/fixture setup evidence only**, not query latency, and
does not prove the cause of Race CI cancellation.

The **new separate test-only query entrypoint** is
`apps/api/tools/run-issue463-ma11-query-proof.mjs`. Do NOT run it without
a new explicit exclusive PostgreSQL/Docker window from Prime. The runner's
pre-existing `ISSUE463_MA11_DISPOSABLE=I_OWN_DISPOSABLE_MA11` and exact
`ISSUE463_MA11_EXPECTED_COMMIT=<clean reviewed 40-hex HEAD>` gates remain
mandatory; inherited URLs/CI/Docker overrides remain prohibited.
The wrapper alone opts into `ISSUE463_MA11_QUERY_PROOF=ENABLE_OWNED_NESTED`.
Running normal `run-issue463-ma11.mjs` remains non-nested by default.

Upon authorization, the separate run is designed to:

1. Launch a **new** official owner-attested PG17 pinned image, loopback only,
   PGDATA **tmpfs**, no host bind, fresh unique PostgreSQL roles/credentials.
   An exact MA11-only startup profile sets `shared_preload_libraries=auto_explain`,
   `logging_collector=on`, `log_destination=jsonlog`, and a bounded JSON
   log in the **same PGDATA tmpfs**. Global auto_explain capture starts
   disabled (`log_min_duration=-1`). No P7 or production default changes.
2. Use existing official 157 Prisma migrations, S04 proof-key, runtime/staff
   writer, protected Option C and P5_TEST provisioning without relaxing any
   grant, ACL or migration checks. Reuse the **existing** MA11 synthetic
   32,240 completed visits + four 4,000-byte/1,000-scalar stress comments.
3. Measure both CA and LM on **separate fresh runtime sessions** for the
   first 9-argument P5 read and legacy 4-argument numeric read, reversing
   first-call order across scopes. A first session call is NOT guaranteed
   physically cold data/OS cache. Emit `physicalCacheColdProven=false` and
   never present single-observation p95 as a representative tail latency.
4. Preserve exact numeric analytics parity, four bounded newest comments,
   payload byte measurements, and `55P03` revoker-first lock timing.
   Retain the original **36 interleaved warm pairs per scope**, reporting
   separate p50/p95 observations, not inventing a benchmark SLA.
5. **Only after latency and lock measurement**, use the disposable
   `postgres` superuser (a credential generated by this exact runner)
   to apply `ALTER ROLE issue463_p7_runtime IN DATABASE <owned_db> SET ...`
   defaults for `auto_explain.log_min_duration=0`, nested SQL, JSON,
   `ANALYZE`, `BUFFERS`, timing, `sample_rate=1`, and parameter logging
   **0**. The role's login/grants/ownership/permissions remain unchanged.
   Open new real runtime-role sessions named `issue463_ma11_nested_CA/LM`,
   issue one real protected P5 call per scope, and close them.
6. Read at most 1.5 MB of fresh server JSON log **only into process memory**
   through the separate owned PG superuser session. Match
   `pid/application_name/database/user`, exactly one actual P5 outer
   9-argument call and at least one non-Result nested plan. The parser
   discards the complete SQL text, bind values, row contents, relation/index
   identifiers and original log JSON; exports only node type, loops, rows,
   timings, shared/temp buffers. PostgreSQL 17 `auto_explain.c` formats
   JSON log as a **single object**, not an array. No raw log is written to
   host evidence, terminal, trace or CI; the tmpfs log is destroyed with
   the attested container. Role-specific logging defaults are reset in
   `finally` before container destruction.
7. Fail closed if the pinned image lacks `auto_explain`, a required
   superuser-only GUC cannot be set safely on the disposable role, the
   collector is not exactly in owned tmpfs, parameter capture is not 0,
   a log exceeds the bound, JSON capture is missing/incomplete, actual
   nested/P5 provenance is not verified, or cleanup is unverified.

The extension uses **superuser-only GUCs** in PostgreSQL 17 (see the official
[`auto_explain` reference](https://www.postgresql.org/docs/17/auto-explain.html)).
Ordinary runtime-role `SET` cannot enable the required nested logging, and
must not be allowed to do so by any new privilege grant. If the controlled
superuser-issued disposable `ALTER ROLE ... IN DATABASE` settings or
server-logging isolation fail during the future real test, report that
exact constraint; **do not** promote the runtime role, set production GUCs,
or substitute the old mirrored SQL plan for an actual nested proof.

**Not yet executed:** pinned-image extension availability, runtime
`ALTER ROLE ... IN DATABASE` defaults, PostgreSQL collector output,
the actual nested query plan and cold/warm measurements. This change is
source-only; all data-specific and Gate B performance conclusions remain
pending the next separately authorized live test. Query-plan instrumentation
is intentionally *after* warm latency measurement so that extra per-node
timing overhead cannot contaminate the measured 36-pair window.
