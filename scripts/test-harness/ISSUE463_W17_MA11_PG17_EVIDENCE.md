# Issue #463 — MA-11 owned PG17 measured read evidence

Recorded 2026-11-27. **Executed evidence: PASS. MA-11 performance acceptance: REVIEW REQUIRED.**
No MA-11 service-level objective or allowed regression percentage is specified by Master Plan v1.3.

## Provenance and isolation

- Tested source commit: `2b2fc54f813cfbdaacbdd5a2a4291b5781e47d7d` on isolated
  `feat/issue463-w17-ma11`, based on Prime `1c4f95f5fc3b9bab513facde28d082984943de01`.
- Reproducible runner: `apps/api/tools/run-issue463-ma11.mjs`; actual workload:
  `packages/database/scripts/issue463-ma11-workload.mjs`.
- Docker Desktop Linux, PostgreSQL 17 pinned image
  `sha256:ab20e934b27ba3ff927c1b4c9ff8cf6c32f315f743efe68dd3441182a87fb085`,
  loopback-only port, tmpfs database, fresh isolated container with unique ownership label.
- Database `issue463_p7_91fb9d28c8b8`; PostgreSQL system identifier
  `7712943426189598761`. Official 157/157 migration checksum checks passed.
- Protected Option C, `PREPARE` → `P2_TEST` → `P5_TEST` → `P5_TEST`
  provisioned successfully. No `RELEASE`, no external credentials or production database.
- Owned container removal verified after the measured run; execution process exit code 0.
- Repeated source `node --check`, `git diff --check`, and
  `pnpm architecture:check` passed (only unrelated existing grandfathered line warnings).

## Workload and measurement method

- Inclusive UTC dates: **2026-10-28 through 2026-11-27 (31 days)**.
- 32,240 additional completed visits and 25,792 rated visits, across the fixture's
  active/historical locations; plus six original adversarial fixture visits and four
  latest payload-stress visits. Company cohort: 32,250 completed / 25,801 rated.
  LM authorized active-location cohort: 16,129 completed / 12,904 rated.
- Four latest synthetic comments each contain 1,000 Unicode scalars / 4,000 UTF-8 bytes.
- Each actor (Company Admin / Location Manager) executed three excluded warm-ups
  per reader, followed by **36 measured real nine-argument P5** and **36 measured
  four-argument legacy** calls. Alternating query order within each pair reduced
  one-sided cache advantage. Client elapsed time includes loopback PostgreSQL
  round-trip and JSON decode; no HTTP/browser overhead.
- `p95` is the nearest-rank 95th percentile of each 36-call cohort. One
  Docker Desktop test run with synthetic data is not production evidence.
  Buffers are generally warm following seed/ANALYZE; **cold-cache latency unmeasured**.

| Scope | Reader | Measured calls | p50 (ms) | p95 (ms) | Max (ms) |
| --- | --- | ---: | ---: | ---: | ---: |
| Company Admin | Nine-argument P5 | 36 | 261.220 | 365.709 | 421.955 |
| Company Admin | Original numeric | 36 | 227.973 | 333.820 | 366.090 |
| Location Manager | Nine-argument P5 | 36 | 172.743 | 228.908 | 246.240 |
| Location Manager | Original numeric | 36 | 156.995 | 194.565 | 205.551 |

- P5 p95 minus legacy p95: **CA +31.889 ms (+9.55%)**; **LM +34.343 ms (+17.65%)**.
  No invented threshold was applied. The positive deltas require performance review.
- Both scopes passed exact deep numeric parity after deleting only the strict nullable
  `comment` property in each latest rating. Both returned at most four recent rows.
- P5 JSON payload: **17,028 bytes**; original numeric JSON: **976 bytes**;
  difference **+16,052 bytes** in this four-large-comment case.
  HTTP wrapper, compression and browser rendering were not measured.
- Deliberate revoker-first membership row lock produced expected SQLSTATE `55P03`
  after **11.729 ms**. This is one measured contention case, not a concurrency SLO.

## Query plans — actual EXPLAIN and limits

**Real runtime function `EXPLAIN (ANALYZE, BUFFERS)`:**

| Scope | Function | Execution (ms) | Shared hits | Shared reads | Temp read | Temp written |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| CA | P5 | 253.246 | 2,963 | 0 | 374 | 374 |
| CA | Legacy | 287.722 | 2,891 | 0 | 248 | 248 |
| LM | P5 | 128.941 | 1,669 | 0 | 0 | 0 |
| LM | Legacy | 83.620 | 1,594 | 0 | 0 | 0 |

These actual function plans report a `Result` node because PostgreSQL
`EXPLAIN` does not expand PL/pgSQL nested statement plans. A separately
authored **diagnostic mirror** of the production cohort/limited child-join SQL
was therefore explained by the disposable migrator:

- Company mirror: 156.218 ms, 2,903 shared hits, 310 temp blocks written;
  `guest_ratings` sequential scan 25,801 rows; two completed-visit bitmap
  heap scans ~16,125 rows each; `Limit` **4 actual rows** and
  `guest_rating_comments_pkey` index scan **4 loops**.
- LM mirror: 129.948 ms, 46,474 shared hits; completed-visit bitmap heap scan
  16,129 rows; guest-rating primary-key index scan **16,129 loops**;
  `Limit` **4 actual rows** and child primary-key scan **4 loops**.
- The mirrored plan is **diagnostic only**. It demonstrates a bounded
  post-LIMIT child read under equivalent predicates, but is not proof of the
  precise internal production function plan. The 16,129 rating index lookups
  are relational nested-loop work within one SQL statement, not an application
  N+1 request; they merit scaling review.

## Important measurement uncertainty / verdict

The earlier unpaired P5-only trial on clean commit
`33546d513bb69e8975125ef28e8fb71817302432` yielded CA p95 147.280 ms
and LM p95 49.424 ms, much faster absolute results on the same 32,240-visit
shape. That trial also passed numeric parity and full cleanup; it confirms
substantial host-load/timing variability. **Do not combine those values with
the paired trial or present this single-run p95 as a stable production SLO.**

The repeatable tool, actual SQL execution, parity, bounded latest-four child
index probes, measured payload and denied lock contention are evidenced.
However, paired relative p95 was slower than the legacy reader and the CA
query spilled temporary blocks. The exact internal PL/pgSQL plan, cold-cache
behavior, concurrent load, browser latency and production-scale per-location
distribution remain unmeasured. **MA-11 performance sign-off remains open**
pending independent assessment of those observed deltas and representative
staging/production-like workload measurements. No production changes were made.
