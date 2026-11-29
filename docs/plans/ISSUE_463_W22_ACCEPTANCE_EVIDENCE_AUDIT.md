# Issue #463 — W22 acceptance evidence audit

Read-only audit against Master v1.3 §12 (100 requirements) and §14 (45 tasks), pinned plan 435c9d753918dc75df74833f0d63e96b643c95aa. Candidate inspected: f262110c4b3298ba2f699d4ec57432d90fbc1f1c. DESIGN FREEZE unchanged. This is an additive audit, not a replacement or relaxation of the [execution handoff](ISSUE_463_IMPLEMENTATION_EXECUTION_HANDOFF.md) (H), whose lines 35–79 and 179–278 preserve each original ID, objective and historical status. All ranges below are inclusive.

**Gate B remains open; Gate C is not authorized.** Evidence does not transfer automatically to a later SHA. No database, heavy test, deployment, migration or production operation was performed by this audit. No percentage of acceptance is inferred from assertion counts.

## Evidence index

| Key | Exact scope and provenance |
|---|---|
| C | H lines 288–301: 28211554 contracts 961/961 and independent W7 oracle 199/199; source/unit only. |
| P | H lines 316, 325, 334, 340–342: full prior P7 at 9d29828d, acc31140, 1c4f95f5, cfe9e409. At cfe9e409, 157/157 hashes, staged PREPARE/P2_TEST/P5_TEST and replay; P2 smoke 230, privacy 26, numeric projection 7, MA/LK 52, final races 56 = 371. Separate dormant 9 and integrity probe 25 or 26 (optional ICU; exact count not in H). Actual mounted API and both browser apps, delayed restore, owned cleanup. H identifies failures at 0412badf/410650be separately. No latest-candidate blanket PASS. |
| R | Prime report for 30c0fd9e: W21 mixed credential 101 and privacy 48 accepted, W22 process exit 0, supervisor rejects expected count 90. W22 source independently counted 94; 8335d929 integrates correction f0ccf114 (script self-check + strict actual/expected 94 guard), guard unit 4/4 reported by W22. No raw 94 JSON receipt inspected in this audit; no corrected P7 full-run evidence supplied. Treat W22 as reported execution, supervisor acceptance pending. |
| A | [MA11 measured PG17](../../scripts/test-harness/ISSUE463_W17_MA11_PG17_EVIDENCE.md): 2b2fc54f, 36 paired calls each scope, actual P5 versus legacy; exact numeric parity, CA p95 +9.55%, LM +17.65%, 17,028 vs 976 bytes, 55P03 at 11.729ms. Actual outer EXPLAIN opaque; nested mirror diagnostic only. No cold/browser/concurrent representative budget or acceptance. Fixture-setup A/B is separate; b48551e3 diagnostics are source, no completed A/B receipt examined. |
| U | W20 populated upgrade source runner and actual old API proof at d42c4066/f262110c; 155→157 official bytes/provision order, old API/new client harness present. No successful populated upgrade and old-binary runtime receipt examined. |
| Ht | W19 raw mounted transport source fb6caa85 + 30c0fd9e; H line 344 targeted Node controller 8/8 after Host fix; actual full AppModule malformed JSON/body-size/Origin/CSRF/duplicate/no-store checks not reached by the reported 30c0fd9e P7 (SQL steps precede browser). |
| V | H lines 334/342: actual capture manifests, unmasked differences; no pixel parity, ADB empty. ff5b03b2 improved capture/fixture source only, not executed by reported aborted P7. |
| G | H lines 330–332/346: historical remote 34288a29 Security CI 6/6 and selected CI lanes; Unit correction local; Race canceled (244 files/1527 cases at later run); exact final CI/security not verified. W9 157×2 and 24/24 grants actual; not a cutover/provision both-order proof. |
| L | H lines 325/336/342: real quarantined pre/post-E restore with synthetic independent signed ledger and late original approval replay, no provider/WAL qualification; historical fault simulator 30/30 reported, later actual PG fault probes source only. |

## All 45 tasks — audit overlay

T01–T05 in each row are the five **original** tasks of that phase; no task IDs removed. The H ledger retains individual task descriptions and older evidence. Each cell states scoped evidence or the specific outstanding condition, not final task acceptance.

| Phase | T01 | T02 | T03 | T04 | T05 |
|---|---|---|---|---|---|
| P0 | H pinned baseline; final refs/CI delta | H frozen hashes; V original matched capture missing | H accepted DEC engineering direction; legal open | H controlled authorization; task-specific legal constraints unresolved | H exact inventory/assignments; final reconciliation |
| P1 | C canonical vectors | C strict union/old response | C strict opt-in | C + P malformed UTF8; Ht full adapter run pending | C independent pure review; CT-08 open |
| P2 | P fresh; U populated pending | P real write/core/guards | P staged ACL/readiness | P/R scoped PG; DB/PR/OC residual below | U/G/L upgrade and operational gaps |
| P3 | P strict real write | P exact scoped and legacy; R SQL races | P safe errors; Ht mounted transport pending | P loss + R SQL; HTTP race/finalize/expiry gaps | Ht/SEC-01 complete audit pending |
| P4 | P mounted field; V no pixel acceptance | H generation unit; real stale matrix | P single POST/loss; remaining failure states | GU matrix partial | V/mobile pending |
| P5 | P actual nine-arg + legacy | P/G exact stage; OC/LK ACL gaps | P real LM HTTP; CA same-XID gap | P/R MA/LK subset; detailed residual below | A measured, performance acceptance open |
| P6 | P typed opt-in; request count matrix | P actual disclosure/null; V pixel gap | H generation/escape source; mounted stale matrix | DU/PR-06 partial | V full-page/card mismatch |
| P7 | P prior actual builds+PG; final SHA rerun | P E2E01/04; U mixed version incomplete | R/Ht and other scoped subsets; no full matrix closure | G exact final CI and P7 not green | independent final review missing |
| P8 | V full raw comparisons missing | physical keyboard/touch/zoom unavailable | U/G/L recovery/legal/provider gaps | independent visual/security final review | release authorization absent; no RELEASE |

## All 100 original requirements — scoped mapping

The following grouped rows enumerate all 100 distinct §12 IDs (CT10 + DB14 + GA8 + MA12 + GU8 + DU7 + SEC4 + VR7 + E2E5 + REL3 + PR9 + OC5 + LK8 = 100). “Scoped” means only the stated subset has evidence, not every conjunct in the requirement. The previous H ledger already marks the independently verified historical CT and E2E subsets; nothing here promotes incomplete rows.

| Original IDs | Evidence and exact remaining gap |
|---|---|
| CT-01–07, CT-09–10 | C scoped contract tests; exact final candidate verification still due. |
| CT-08 | P actual malformed UTF8; Ht raw JSON/media/body-size/error/no-echo source; actual mounted run pending. |
| DB-01, DB-10 | P fresh 157/readiness; U populated historical 155→157, actual old API/new API failure readiness permutations not accepted. |
| DB-02, DB-08, DB-09, DB-13 | P canonical 196 SQL vectors and constraints, immutable parent/direct runtime negatives; integrity probe and staged ACL; alternate collation optional receipt and full exact helper/owner/grant/search_path/negative inventory still need exact mapping. |
| DB-03, DB-04, DB-11, DB-12 | P atomic committed pair, retry/conflict and intended visit denial, committed response loss. Missing actual rollback injection after each insert/finalize, exhaustive R01–10/R18, null/wrong ID matrix and before-commit loss. |
| DB-05, DB-06 | R 101 reported accepted; actual browser/browser and mixed bearer/browser identical/null/conflicting races; check each scenario against exact receipt, rerun final SHA. |
| DB-07 | R 48 reported accepted, actual credential mutation and privacy ordering; distinguish guest generation/revoke/expiry from staff W22. Verify every requested deadline/order and post-lock clock case. |
| DB-14 | P integrity DDL contention/rollback; G shared roles; U actual populated migration failure/recovery and cutover interleavings pending. |
| GA-01–03 | P current bearer/browser, scoped writes/selected expiry/mismatch; incomplete/cancelled/consumed/exact 24h and tenant/location selector full HTTP matrix remains. |
| GA-04 | source marker/intended ID plus SQL scope; actual marker-check-to-fetch cookie replacement race not shown. |
| GA-05 | P safe strict errors; Ht mounted raw/Origin/CSRF/duplicate/no-store checks pending execution; actual admission 429/503 and unchanged effects remain. |
| GA-06–08 | P exact and conflicting retry/response loss, R SQL mixed credentials; all R03–23, mixed HTTP/finalize rollback and exact before/after-expiry retry pending. |
| MA-01–12 | Detailed individual table below; no blanket closure. |
| GU-01–03 | P mounted fill/submit and one POST; V exact placement; edit/clear/comment-alone/double-click/back and pending edit states matrix. |
| GU-04–06 | P committed-response loss/no auto resend; H unit definite/unknown/generation; mounted 429/editable, malformed success, navigation/credential A→B→A, durable storage inspection pending. |
| GU-07–08 | P typed browser and legacy, automatic open; full transport negatives/manual return and unaffected screen review. |
| DU-01–02 | P two text toggles and null history; exact panel/request count and one-open/toggle-close matrix pending. |
| DU-03–04 | H component ARIA/plain text and contract Unicode; real keyboard/focus/hidden and hostile long mixed text matrix missing. |
| DU-05–07 | H generation/identity units, P numeric parity; mounted stale scope/theme/locale/reset/empty/error/loading and V neighbor/pixel acceptance pending. |
| SEC-01–04 | P/R staged ACL and safe scoped errors; Ht response sentinel source. Full telemetry/audit/export/storage/URL/DB log sentinel, hostile UI/network, privacy ops and exact G security remain. |
| VR-01–06 | V previous raw mismatches, improved capture source; actual frozen/original/candidate state/viewport/environment parity, repeat and independent verdict pending. |
| VR-07 | physical mobile keyboard/touch/scroll/zoom/focus not performed. |
| E2E-01, E2E-04 | P historically verified actual real browser flow and single committed-loss POST; final exact repeat. |
| E2E-02–03 | P stars-only/history/numeric and LM/foreign deny scoped; both credential paths and full actual stale scope/CA matrix pending. |
| E2E-05 | U actual mixed-version baseline old API/new client proof pending. |
| REL-01–03 | G exact final CI, P/U/L recovery and independent review; no release authorization. |
| PR-01–04 | P pair/child/immutable, privacy 26; R 48 writer/erase cases. Remaining rollback injection, exhaustive erased retry lifecycle/digest absence, HOLD/pending release/expiry, complete A/E/P negatives. |
| PR-05 | P final races 56 reader vs HOLD/ERASE both orders; R writer vs erase replay. NO_RECORD closure, all interleavings and final exact receipts remain. |
| PR-06 | P SQL suppression/numeric parity; mounted fresh disclosure clearing and prior-byte policy remain. |
| PR-07–08 | L synthetic delayed restore and fail-closed evidence; actual provider, approval/rights/operators/backup/WAL residual lifetime and durable independent fault recovery remain. |
| PR-09 | P missing/revoked notice denied, no parent/child, legacy unchanged; republish/missing case/exact notice and concurrent lock matrix pending. |
| OC-01–02 | P exact staged F/P/A/E and dormant negative 9, G grant race; complete effective ACL/no inheritance/SET/grant/private helper and old runtime compatibility U. |
| OC-03–05 | P staged replay; U readiness old/new, interrupted provisioning and both-order cutover/migration/provision, stale-tool/retired grant denial and all missing capability negatives remain. Production RELEASE is separately gated. |
| LK-01–08 | Detailed individual table below. |

## MA/LK focused assessment

File paths below are relative to packages/database/scripts unless marked API. Direct M mutations are synthetic privileged SQL to demonstrate row-level locks; they are not real HTTP lifecycle authority commands.

| ID | Actual scoped evidence / source | Residual acceptance |
|---|---|---|
| MA-01 | P ma-lk 52 CA company and LM scope, max4; R CA DST company. | CA authorized single Location and actual standard-MFA+entitlement HTTP. |
| MA-02 | P actual LM location, company/foreign denial; MA/LK grant checks. | Same-org other-location (including active ungranted) and complete HTTP scope matrix. |
| MA-03 | P org/member/subscription/location revoked and foreign scope; R user disabled both orders. | Supervisor/employee exact HTTP/direct role denial, inactive state and same-org negatives. |
| MA-04 | P wrong/expired/revoked bearer, retired factor; R rotation, idle/age/access expiry after wait. | Missing bearer and all mounted HTTP MFA/credential cases; joint access/absolute expiry is constrained by schema. |
| MA-05 | P wrong bearer, foreign org/location, LM company. | Full forged session/user/member/created-at, missing selector and valid foreign bearer matrix; do not infer from SQL signature. |
| MA-06 | P projection 7 and numeric parity, raw runtime SELECT deny. | Arbitrary-selector numeric text-free on representative foreign data plus all private helper/column ACL negatives. |
| MA-07 | P ma-lk writer-first six, reader-first member, non-RC/lock timeout; final-races 56 dual readers promotion; R remaining reader-first and user/session both orders plus expiry. | Role writer-first and actual lifecycle/advisory lock sequence distinct from direct row mutation; same-XID CA/LM LK-01; exact corrected 94 supervisor receipt; no broader deadlock guarantee. |
| MA-08 | P full stripped numeric parity, zero cohort; R 23/25h DST, late rating, UTC historical scope, exact ordered rows. | Same-statement static fixture parity not a concurrent snapshot proof; actual HTTP DST/late cases and final integrated receipt. |
| MA-09 | P latest four, ties, row keys, no internal UUIDs, historical null. | Actual pseudoref collision fail-closed and full correct-row/HTTP matrix; code branch alone not proof. |
| MA-10 | P 1c4f95f5 real strict query/31d/overlong/no-store and scoped response. | Exact final candidate mounted receipt; prior scoped evidence retained. |
| MA-11 | A measurements and actual SQL outer EXPLAIN, four-loop diagnostic mirror. | Actual internal plan/bounded child probes, cold/warm and concurrent/browser representative budget and sign-off. A/B fixture setup not read latency. |
| MA-12 | P staged F/R/nested locker EXECUTE + no R raw; G role inventory. | Full effective ACL/readiness negative matrix and protected Writer unchanged on exact candidate. |
| LK-01 | P real LM route, nested SHARED source; API rating-feedback-protected-reader.test.ts unit mock. | Real CA and LM same XID preheld locks/no upgrade, CA activity touch vs direct SQL no touch, no extra role acquisition. |
| LK-02 | P committed revoked/expired/wrong bearer; R direct user revoke/session rotate/revoke with actual observed waits and postcommit denial, expiry during advisory wait. | Exact wrong selector matrix, independently isolated absolute expiry impossible with access<=absolute; official lifecycle path and corrected receipt. |
| LK-03 | P writer-first membership/org/subscription/location/grant/factor and reader-first membership; R reader-first remaining five; P final dual-reader role promotion. | Revoker-first explicit role change and complete lifecycle ordering (row status update does not prove role variant). |
| LK-04 | P final-races 56: two separate SHARED readers; promotion stays blocked after first release, then completes. | Actual org/member/location lifecycle writers and no new wait cycle across orderings. |
| LK-05 | P narrow guard and direct ACL source/catalog, W20 integrity scope. | Explicit all guard CHECK and effective column inventory, same-value UPDATE trigger/audit/MVCC no business side effects. |
| LK-06 | P non-RC 42501, bounded 55P03, fresh retry; API mock error mapping. | Actual deadlock 40P01, cancel 57014, safe HTTP/no partial data and fresh retry under each. |
| LK-07 | P exact latest triples, HOLD/ERASE both orders and fresh suppression; R mixed guest writes separate. | Concurrent new rating vs reader snapshot, correct row and latest four during race; no collision branch runtime evidence. |
| LK-08 | P final clock logic, R four expiry waits, committed user/session revocations; A one measured lock wait. | W22 tests expiry after org fence **before** numeric projection, not expiry injected between cohort/child read and final return. Comment retention expiry during read, full final clock boundary and lock leak/budget remain unproved. |

### W22 94 assertion inventory (30c0fd9e source; 8335d929 corrected receipt)

- Identity: four connection identities, one PG17/system, one protected stage = 6.
- Cohorts: two periods × (one timezone boundary + two actors × four exact parity/metric/row/timezone checks) = 18.
- Reader-first: eight scenarios × four checks + one rotated-bearer success = 33. Organization, subscription, location, grant, factor, user, session revoke, session rotate.
- Writer-first: three scenarios × four checks + one rotated-bearer success = 13. User, session revoke, session rotate.
- Expiry: four scenarios × six checks = 24. Initial valid; observed blocker; not yet expired; expired while held; exact 42501 after release; fresh read 42501. CA idle/age, LM access/joint expiry.
- Total 6+18+33+13+24 = 94. Original 90 expectation was a counting defect; no evidence that a test failed in W22 script. Do not credit corrected receipt until actual clean-candidate rerun passes both exact guards. No timeout acceptance or source changes to business predicates.

**Priority gaps:** populated 155→157 and mixed binary compatibility (U); exact P7 rerun (R/Ht/V/L) with full supervisor receipts; remaining MA/LK same-XID, direct selector, collision, concurrency/cancel/final-clock cases and performance review (A); full original per-ID matrix and exact CI/security (G); frozen pixel/device proof (V); independent final review. Gate C durable provider/rights/notice/WAL/restore operational proof and separate owner RELEASE approval remain distinct. This audit does not authorize implementation outside current scope.

## Source-only reconciliation during W17 exclusive measurement

Prime HEAD remained `f262110c4b3298ba2f699d4ec57432d90fbc1f1c`, clean at inspection; no newer integrated evidence assumed. The following finer-grained corrections supersede the corresponding broad descriptions above, not the immutable Master or earlier run records. File names are relative to `packages/database/scripts` unless prefixed API. No new runtime result or gate acceptance is asserted.

| IDs | Exact test-source anchor and evidence boundary |
|---|---|
| MA-01–03, MA-05 | `issue463-p5-disposable-ma-lk.mjs:81–125`: CA company [6,5,3.0000,0.833333,4], LM location [5,4,3.2500,0.800000,4], strict row keys, wrong bearer, foreign org/Location, LM company and expired bearer. `issue463-p5-disposable-fixture.mjs:27–49` has only CA/LM users, one active authorized and one inactive historical same-org location; not active ungranted or supervisor/employee coverage. CA single-Location, missing/wrong session/user/member/creation timestamp and valid foreign credential combinations remain distinct probes. |
| MA-03/04/07, LK-02/03 | `issue463-p5-disposable-ma-lk.mjs:127–154,161–205`: committed membership status revocation restored for reuse, six writer-first NOWAIT cases roll back (so not committed organization/subscription/location/grant denial), reader-first member update waits then rolls back, committed factor/session revocations deny. W22 adds commits and fresh denial for the remaining classes, and user/session both orders. Do not attribute those W22 commits to the prior 52. |
| MA-06/09/12 | `issue463-p5-disposable-projection.mjs:28–55` asserts bounded nullable shape, exact legacy parity, wrong bearer and raw column denial. `issue463-p5-disposable-ma-lk.mjs:61–80,89–113` checks F nested EXECUTE, R projection EXECUTE, F text privilege, no R table SELECT and F function count two, strict row keys and no visit UUIDs. Not exhaustive effective ACL, arbitrary-selector foreign data or actual pseudoref collision. |
| MA-07/08, LK-04/07 | `issue463-p5-final-races.mjs:95–154,155–190,214–254`: actual A/E HOLD and ERASE reader-first/executor-first, observed waits and NOWAIT, null after commit with parent preserved; dual SHARED readers block role promotion until both release, then promoted LM without MFA denied; zero-cohort full parity, tie on both timestamps resolved by UUID DESC. No direct role writer-first or concurrent newly rated row. `issue463-p5-extra-cohort.mjs:37–71` adds same-statement legacy parity, exact NY boundaries and late rating; it does not introduce a concurrent writer. |
| LK-06/08 | `issue463-p5-disposable-ma-lk.mjs:123–126,187–197` executes repeatable-read rejection and 120ms advisory timeout with rollback/fresh retry. API `test/rating-feedback-protected-reader.test.ts:93–109` mocks 40P01/57014 mapping, not actual PG deadlock/cancellation. W22 expiry `issue463-p5-extra-ma-lk.mjs:147–178` waits at org advisory fence before cohort, then exact denial; does not force expiry after latest selection or before final text disclosure. |
| DB-07 | `issue463-p2-credential-privacy-races.mjs:81–152` contains seven authority orderings: browser generation first/second, bearer forced expiry first/second, bearer revoke first/second, browser revoke first only. Mutating expiry timestamp into the past is not equivalent to an unchanged deadline crossing while the writer waits; browser revoke writer-first and browser expiry both directions not in these seven. Do not count staff W22 as guest DB-07. |
| DB-08/13/14 | `issue463-db-integrity-lock-proof.mjs:64–82` actual parent and child immutability plus R/A/E direct raw SELECT/UPDATE/DELETE/TRUNCATE denial. Lines 84–102 compare one representative input under default/C and optional ICU expression collation; line 143 explicitly says actualDatabaseCollationProven:false, migrationUpgradeProven:false. Lines 104–139 execute synthetic DDL contention/failed transaction and prove original data unchanged, not actual migration upgrade recovery. |
| GA-07 | API `test/issue463-browser-mixed-http-races.ts:47–131` actual intended mounted source: three Promise.all concurrent scenarios (legacy2/browser4 null, bearer4/browser4 identical, browser4/bearer4 comment conflict), exact status pairs, one parent/child cardinality, timestamp, winner and two counted Class-C events grouped by visit. API `test/issue463-rating-comments.browser.proof.ts:94–98` invokes it before app builds. No observed lock barrier and no real finalize-failure injection in this helper. It was not reached by the reported 30c0fd9e SQL receipt rejection; no runtime credit yet. |
| PR-02/03/05/09 | `issue463-p2-disposable-privacy-races.mjs:42–91` already proves busy due-row progress, idempotent expiry, unique EXPIRE receipt, terminal HOLD/RELEASE denial and no resurrection. Lines 92–115 explicitly prove revoked notice blocks new text without stars downgrade, ERASE approval on no child yields NO_RECORD_WAIT, command completed_at remains NULL during submission window, missing HOLD denied. This **does** cover open-window false closure in prior scoped 26; terminal closure after window and remaining lifecycle/notice matrix still open. W21 writer/erase race uses a previously committed pair for erase-first (lines 194–213), not a first-ever submission against missing child. |

W17 setup experiment: the tracked `scripts/test-harness/ISSUE463_W17_FIXTURE_AB_PREPARED.md:200–313` records two failed attempts, the first without a localized stage, the second at baseline155 fixture 1 runtime provisioning after all 155 checksums, cleanup verified and no paired timings. The missing official S04 key step is a deterministic source defect consistent with that failure, not a proven sole cause. The same official S04 command is required in both arms, before runtime provision; even a completed A/B measures fixture setup, not MA-11 protected reader latency. Exclusive execution remains with W17. No result for the current measurement window was available to this audit.
## a4c1e6a4 — actual reported 42/42 and remaining acceptance matrix

Candidate `a4c1e6a42e77ef6c466f660dbfefbb675e43bac3`, compared to `d3d7cd0c4afea7df744b34daa3d7e27ee9c2359d`. The new `issue463-p5-selector-xid-proof.mjs` is byte-identical to worker commit 5a670e36; integration 5e6e1a6e and supervisor registration a4c1e6a4 require exact actual/expected 42 and execute it after the existing W22 94. Diff between these candidate SHAs is tests/tools/docs only; no changes under API production src, Customer/Dashboard, contracts, migrations or Master. Earlier audit file is identical between worker and Prime at the inspected SHA. This is a source-only reconciliation, not independently rerun evidence.

### SHA-specific evidence updates (supersede previous open runtime checkpoints only)

| Candidate | Scoped recorded/reported result | Not established |
|---|---|---|
| f262110c4b3298ba2f699d4ec57432d90fbc1f1c | H:356, actual 155→157 official Prisma migration, 15 before/19 after checks, original data/legacy SQL/R ACL/dormant 4arg and owned cleanup, exit0. | Old binary HTTP, strengthened 16/20 and catalog replay, actual failed migration recovery; 9301035d expanded replay/catalog source is not the earlier run. |
| d3d7cd0c4afea7df744b34daa3d7e27ee9c2359d | Prime reported exact SQL 101/48/94 PASS, mounted HTTP and Guest committed, dashboard capture failed, owned cleanup verified. Earlier 30c0fd9e exit0/90 mismatch remains historical failure, not erased. At d3d7cd0c, RETRIES_VERIFIED follows raw transport, observer, mixed HTTP and actual finalize seam rollback; GUEST_COMMITTED follows actual Guest writes/lost response. | No complete P7, no Dashboard scope parity/visual/late restore execution at this SHA established. |
| a4c1e6a42e77ef6c466f660dbfefbb675e43bac3 | Prime reports SQL 101/48/94 and new 42/42 PASS. New 42 = 4 identity + 5 scope + 16 selector + 12 preheld XID + 5 role. Supervisor registration exact and script self-check verified from source. | Raw run receipt not independently inspected. No new mounted Dashboard, historical restore or cleanup outcome supplied for this specific SHA; do not transfer d3d7cd0c milestones or cleanup. |
| 2ca1f982f3a733dffe6a46c2dcc02d09e2e76aa8 | Tracked W17 report lines 315–326: third A/B failed at fixture7 baseline teardown 42501, six fixtures/three pairs finished, no numeric timings retained, owned cleanup verified. Later 0b69ad0a adds substage/partial receipt and nested-plan structural parser. | No final A/B or actual nested MA11 plan receipt in inspected tracked evidence. Any separate later W17 result needs exact SHA/numeric receipt, not a source inference. |

### Updated scoped requirement assessment

For practical follow-up, 18 IDs have evidence for their named scoped requirement (not final acceptance): CT-01–10, DB-05/06, GA-07, MA-05/08/10, E2E-01/04. CT-01–07/09/10 and E2E-01/04 retain prior H evidence; the added scoped entries are CT-08 (actual raw malformed UTF8/JSON, media and oversized parser error/no echo; existing oversized response 500 INTERNAL_ERROR is not endorsement of ideal HTTP semantics), DB-05/06 (101 exact mixed races, both credential modes, canonical identical and conflicts, winner/timestamp persistence), GA-07 (three concurrent actual mounted mixed cases with Class-C accounting; real original finalize followed by test-only injected failure rolls back both rating rows, bearer/browser retry succeeds), MA-05 (42 actual missing/forged session/user/bearer/created/member/org combinations with two real authorized tenants, plus prior wrong bearer), MA-08 (94 actual same-statement CA/LM DST 23/25h, late rating and per-location cohort parity + earlier zero cohort), MA-10 (prior 1c4f95f5 mounted 31-day inclusive, overlong/invalid query/no-store/strict output). All remain subject to exact final candidate and independent review. Scoped sufficiency is audit judgment, not owner acceptance or a count of closed requirements.

**82 IDs still have a concrete unclosed acceptance conjunct** (the following rows enumerate all 82; no omitted original IDs). Cross-cutting final-candidate CI/P7 and independent review still apply to all 100.

| Exact unclosed IDs | Concrete blocker(s), after reported evidence |
|---|---|
| DB-01 | Populated SQL migration scoped PASS f262110c; exact strengthened catalog/readiness replay and full final upgrade acceptance outstanding. |
| DB-02/03/04 | Exhaustive direct constraint negatives; distinct failure after parent insert vs after child insert (GA07 covers after real finalize only); full R01–10/R18 immutable timestamp outcomes. |
| DB-07/08/09 | Seven guest mutation orderings cover forced expiry/revocation/generation, not browser revoke writer-first or natural elapsed expiry while blocked; exhaustive effective table/column and signature/helper/owner/ACL negatives. |
| DB-10/11/12/13/14 | Old binary readiness and exact missing-capability negative matrix; actual before-commit response loss separate from after-finalize rollback/committed loss; null/mismatched direct overload full selectors; alternate database-level collation (expression-level already measured); actual migration retry/cutover overlap and recovery. |
| GA-01/02/03 | Both credential modes scoped writes, still incomplete/cancelled/consumed/revoked/24h exact boundary and full wrong visit/tenant/location negative matrix; review exact positive/negative coverage before closure. |
| GA-04/05/06/08 | Actual marker→fetch cookie replacement; raw Origin/CSRF/duplicate/no-store and test-injected 503 now evidenced at d3, real admission 429/503 and unchanged accounting still separate; exhaustive R03–23; retry across actual credential expiry. |
| MA-01/02/03/04 | New 42 adds CA active Location, LM active-ungranted/inactive denial, explicit supervisor and employee denial (same LM session after direct role change), second tenant valid CA, prior 94 covers user/session and timed MFA. Actual CA standard-MFA+entitlement company/location mounted route, full same-org/foreign HTTP, genuine role lifecycle and credential/MFA matrix remain. |
| MA-06/07/09/11/12 | Arbitrary foreign selector legacy projection on real foreign populated data plus private-helper ACL; actual management lifecycle/advisory ordering distinct from synthetic M direct mutations; pseudoref collision branch and exact row association; actual internal plan, cold/warm/load/browser representative budget; complete owner-to-owner/effective ACL/readiness/Writer regression. |
| GU-01–08 | Exact frozen placement, editing/clear/comment-alone, double-click/pending/back, mounted definite 429, unknown/conflict/malformed success, stale A→B→A and actual storage, exact transport/manual return and untouched screens. d3 committed real Guest is not all UI states. |
| DU-01–07 | Prior historical browser disclosure/null and numeric parity preserved; current dashboard capture failure, exact no-extra-request/one-open behavior, keyboard/hidden, hostile text and stale scope/theme/locale/retry/empty/error, neighbors and placement. New capture source is not runtime visual evidence. |
| SEC-01/02/03/04 | Mounted bounded observer checks only its actual console logger and selected sentinel; no all telemetry/error/audit/export/storage/URL/DB parameter log proof. Hostile mounted UI/network and full final grants/security CI pending. Approved actual notice/rights/retention/backup operational proof is Gate C (see below), not a new code test claim. |
| VR-01–07 | Full original/frozen/candidate comparable raw states (branding, timestamps, pseudoref, shell mismatch), repeat environment parity, error and responsive states; no pixel waiver, physical device touch/keyboard/zoom unavailable. |
| E2E-02/03/05 | Current Guest stars-only committed but full Dashboard historical/no icon/KPI parity and scope/stale UI final evidence missing; actual mixed old API/new client and rollback/reconnect after migration unproved. |
| REL-01/02/03 | Exact final official Unit/all PG/CI/security, complete real P7 and independent review; mixed-version restore/rollback, release runbook and separate owner decision. |
| PR-01/02/03/04 | Finalize rollback now evidenced at mounted seam; each insert failure distinct, full terminal retry R20–23/absence of residual content digest, full HOLD/pending/RELEASE/expiry and A/E/P binding/ACL negatives. |
| PR-05/06 | Prior NO_RECORD_WAIT/no premature completion + actual reader and writer vs E races; closed-window case and remaining first-submission/no-record interleavings. SQL held/erased/expired suppression and parity established; fresh mounted disclosure clearance pending (previously delivered bytes not retractable). |
| PR-07/08/09 | Engineering notice denies/replay and synthetic late signed ERASE restore established; exact notice republish/race and independent historical PG fault suite final run; actual durable provider, operator/rights/retention/WAL proof distinct Gate C. |
| OC-01/02/03/04/05 | Staged F/P/R/A/E and dormant negative evidence; exact catalog replay source only at 9301035d, complete effective grant/SET/NOINHERIT and owner inventory, interrupted tx and cutover/migration/provision races, missing readiness capability permutations, old stale tool denied. Production RELEASE execution prohibited before separate approval. |
| LK-01/02/03/04 | 42 actual direct runtime nested lock composition (CA preheld EXCLUSIVE and LM SHARED, same XID, no exclusive upgrade, no activity touch); mounted CA activity-touch XID/real transaction path still missing. 94 timed waits + 42 selectors and role writer-first complement 52/56. Actual org/member/location lifecycle writer ordering, no broader deadlock claim; LM/CA genuine HTTP authorities separate. |
| LK-05/06/07/08 | Complete inert constant guard CHECK/ACL/same-value trigger/audit/MVCC; real 40P01/57014 safe rollback and retry; concurrent newly rated row versus exact numeric/latest triple snapshot; expiry after cohort/child selection or before final return, retention expiry and lock leak/budget. W22 94 tests expiry at earlier org fence only. |

### Original 45 task IDs: remaining phase-specific obligations

All 45 objectives in the earlier table still apply. No entire phase is accepted from a passing subset. The latest delta affects the following original task groups; unchanged groups retain their previously mapped blockers.

| Original task IDs | Latest delta and still needed |
|---|---|
| P0-T01–05 | Reconciled references and original freeze; final baseline delta, independent exact environment and remaining architecture-changing legal decision only. |
| P1-T01–05 | Historical C contract/oracle and new mounted CT08 evidence; exact final verification/independent review, no new contract redesign. |
| P2-T01–05 | Actual populated SQL, mixed races, finalize rollback; exact catalog replay/readiness/legacy binary, residual DB/PR/OC and migration failure recovery. |
| P3-T01–05 | d3 actual raw transport/mixed credential/observer/finalize and committed Guest evidence; GA boundary/cookie/admission/retry/telemetry gaps above. |
| P4-T01–05 | Guest runtime commit, no blanket visual/UI acceptance; GU/VR remaining. |
| P5-T01–05 | 94+42 separate accepted SQL receipts at a4; direct authority/XID improved; remaining individual MA/LK/OC, mounted CA and MA11 plan/budget. |
| P6-T01–05 | New diagnostics/capture source; no a4 mounted result supplied; DU/PR06/VR pending. |
| P7-T01–05 | Prior actual P7 scoped runs; a4 SQL now includes 42, final integrated E2E/historical faults/negative matrix/CI/review not complete. |
| P8-T01–05 | Full pixel/device acceptance and release/recovery review still pending; P8-T05 actual production release solely Gate C and unauthorized. |

**Gate B vs Gate C:** Gate B must close concrete engineering acceptance gaps, exact PR CI/security and real P7 (including isolated recovery and evidence-preserving review), with frozen visual/device acceptance. No need to perform real production RELEASE, provider deployment or live collection to prove Gate B. Gate C separately requires actual notice/lawful basis, named/authorized privacy operators and rights/hold workflow, qualified independent disposition provider, real restore/WAL/backup residual lifetime and admission ordering, deployment readiness and distinct owner release approval (PR07/08, SEC03, REL02/03, OC03 release, P8-T03/T05 operational components). Any unresolved legal choice that changes architecture still blocks the affected engineering work, not unrelated tasks. No release or merge authorization inferred.

No database or tests executed in this audit; Git/source inspection only. No modifications to Prime.
