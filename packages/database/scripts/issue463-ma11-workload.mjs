// Actual P5 + legacy SQL benchmark. Caller must supply an attested disposable P7 database.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import pg from "pg";
import { assertP7SqlTarget } from "../../../apps/api/tools/issue463-browser-proof-sql-target.mjs";
import { seedFeedbackReaderFixture } from "./issue463-p5-disposable-fixture.mjs";
import {
  summarizeMa11LatencyWindow,
} from "../../../scripts/test-harness/issue463-w17-ma11-nested-structural.mjs";
import { captureOwnedMa11NestedPlans } from "./issue463-ma11-nested-query-proof.mjs";
import { measureMa11FirstConnection } from "./issue463-ma11-first-connection.mjs";

await assertP7SqlTarget();
const migration = new pg.Client({ connectionString: process.env.MIGRATION_DATABASE_URL });
const runtime = new pg.Client({ connectionString: process.env.DATABASE_URL });
const newSql = `SELECT public.management_rating_feedback_projection(
  $1::uuid,$2::uuid,$3::text,$4::timestamptz,$5::uuid,
  $6::uuid,$7::uuid,$8::date,$9::date) AS value`;
const oldSql = `SELECT public.management_rating_analytics_projection(
  $1::uuid,$2::uuid,$3::date,$4::date) AS value`;
const percentile = (values, ratio) => {
  const ordered = [...values].sort((a, b) => a - b);
  return Math.round(ordered[Math.ceil(ratio * ordered.length) - 1] * 1000) / 1000;
};
const round = (n) => Math.round(n * 1000) / 1000;
const bytes = (value) => Buffer.byteLength(JSON.stringify(value), "utf8");
const queryProof = process.env.ISSUE463_MA11_QUERY_PROOF === "ENABLE_OWNED_NESTED";
const plan = async (client, sql, args) => {
  const { rows } = await client.query(
    "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, args);
  const data = rows[0]["QUERY PLAN"][0];
  return {
    durationMs: data["Execution Time"],
    rootNode: data.Plan["Node Type"],
    rootRows: data.Plan["Actual Rows"],
    sharedHits: data.Plan["Shared Hit Blocks"],
    sharedReads: data.Plan["Shared Read Blocks"],
    tempRead: data.Plan["Temp Read Blocks"],
    tempWritten: data.Plan["Temp Written Blocks"],
  };
};
// EXPLAIN on the PL/pgSQL call reports the inclusive Result node only.
// This separately exposes its equivalent bounded SQL cohort/child join shape.
const innerSql = `WITH location_bounds AS (
    SELECT l.id,l.name,l.timezone,
      ($3::date::timestamp AT TIME ZONE l.timezone) AS period_start,
      (($4::date+1)::timestamp AT TIME ZONE l.timezone) AS period_end
    FROM public.locations AS l WHERE l.organization_id=$1::uuid
      AND ($2::uuid IS NULL OR l.id=$2::uuid)
  ), completed_visits AS MATERIALIZED (
    SELECT s.id,s.organization_id,s.location_id,s.completed_at,
      r.rating,r.rated_at
    FROM location_bounds b JOIN public.valet_sessions s
      ON s.organization_id=$1::uuid AND s.location_id=b.id
     AND s.state='COMPLETED' AND s.completed_at>=b.period_start
     AND s.completed_at<b.period_end
    LEFT JOIN public.guest_ratings r
      ON r.organization_id=s.organization_id AND r.location_id=s.location_id
     AND r.valet_session_id=s.id
  ), latest AS (
    SELECT * FROM completed_visits WHERE rating IS NOT NULL
    ORDER BY rated_at DESC,completed_at DESC,id DESC LIMIT 4
  ) SELECT latest.id,c.comment_text FROM latest
  LEFT JOIN public.guest_rating_comments c
    ON c.organization_id=latest.organization_id
   AND c.location_id=latest.location_id AND c.valet_session_id=latest.id`;
const innerExplain = async (scope,org,from,to) => {
  const {rows}=await migration.query(
    "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) "+innerSql,
    [org,scope,from,to]);
  const raw=rows[0]["QUERY PLAN"][0];
  const nodes=[];
  function traverse(node) {
    nodes.push({
      type:node["Node Type"],relation:node["Relation Name"]??null,
      actualRows:node["Actual Rows"],
      loops:node["Actual Loops"],
      index:node["Index Name"]??null,
    });
    for(const item of node.Plans??[])traverse(item);
  }
  traverse(raw.Plan);
  const limits=nodes.filter(node=>node.type==="Limit");
  assert.ok(limits.length>0 && limits.every(node=>node.actualRows<=4));
  return {
    diagnosticOnly:true,executionMs:raw["Execution Time"],
    rootSharedHits:raw.Plan["Shared Hit Blocks"],
    rootSharedReads:raw.Plan["Shared Read Blocks"],
    rootTempRead:raw.Plan["Temp Read Blocks"],
    rootTempWritten:raw.Plan["Temp Written Blocks"],
    limits,scans:nodes.filter(node=>/Scan$/u.test(node.type)),
  };
};

let fixture;
try {
  await migration.connect();
  await runtime.connect();
  await migration.query("SET statement_timeout='120s'");
  await runtime.query("SET statement_timeout='20s'");
  fixture = await seedFeedbackReaderFixture(migration);
  // 31 inclusive UTC days, 2 locations, 520 completed visits per day/location.
  // 32,240 completed + four top-of-period payload stress visits. No external data.
  await migration.query(`CREATE TEMP TABLE ma11_seed AS
    SELECT gen_random_uuid() AS id, loc, day, ordinal,
      (date_trunc('day',clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
        - day * interval '1 day'
        + ordinal * interval '10 seconds' AS completed_at
    FROM (VALUES ($1::uuid),($2::uuid)) AS locations(loc)
    CROSS JOIN generate_series(0,30) AS days(day)
    CROSS JOIN generate_series(1,520) AS ordinals(ordinal)`,
    [fixture.ids.active, fixture.ids.historical]);
  const added = (await migration.query(
    "SELECT count(*)::integer count FROM ma11_seed")).rows[0].count;
  assert.equal(added, 32240);
  await migration.query(`INSERT INTO public.vehicles
    (id,organization_id,temporary_descriptor,updated_at)
    SELECT id,$1,'MA11 disposable',clock_timestamp() FROM ma11_seed`,
    [fixture.ids.org]);
  await migration.query(`INSERT INTO public.valet_sessions
    (id,organization_id,location_id,vehicle_id,state,
     checked_in_by_membership_id,customer_access_token_hash,
     customer_access_expires_at,completed_at,updated_at)
    SELECT id,$1,loc,id,'COMPLETED',$2,
      'sha256:v1:'||encode(sha256(convert_to(id::text,'UTF8')),'hex'),
      clock_timestamp()+interval '1 day',completed_at,clock_timestamp()
    FROM ma11_seed`,[fixture.ids.org,fixture.ids.lmMember]);
  await migration.query(`INSERT INTO public.guest_ratings
    (organization_id,location_id,valet_session_id,rating,rated_at)
    SELECT $1,loc,id,1+(ordinal % 5),completed_at+interval '1 minute'
    FROM ma11_seed WHERE ordinal % 5<>0`,[fixture.ids.org]);
  await migration.query(`INSERT INTO public.guest_rating_comments
    (organization_id,location_id,valet_session_id,comment_text,state,
     retention_expires_at,notice_version)
    SELECT $1,loc,id,
      substring((SELECT string_agg(md5(s.id::text||n.i::text),'')
        FROM generate_series(1,32) AS n(i)) from 1 for 1000),
      'PRESENT',clock_timestamp()+interval '30 days',1
    FROM ma11_seed AS s WHERE ordinal % 5<>0 AND ordinal % 4=0`,[fixture.ids.org]);
  // Four latest rows have the contract's maximal 1000-scalar / 4000-UTF8 text.
  await migration.query(`CREATE TEMP TABLE ma11_latest AS
    SELECT gen_random_uuid() AS id, ordinal
    FROM generate_series(1,4) AS n(ordinal)`);
  await migration.query(`INSERT INTO public.vehicles(id,organization_id,temporary_descriptor,updated_at)
    SELECT id,$1,'MA11 payload',clock_timestamp() FROM ma11_latest`,[fixture.ids.org]);
  await migration.query(`INSERT INTO public.valet_sessions
    (id,organization_id,location_id,vehicle_id,state,checked_in_by_membership_id,
     customer_access_token_hash,customer_access_expires_at,completed_at,updated_at)
    SELECT id,$1,$2,id,'COMPLETED',$3,
      'sha256:v1:'||encode(sha256(convert_to(id::text,'UTF8')),'hex'),
      clock_timestamp()+interval '1 day',
      clock_timestamp()-interval '20 minutes' + ordinal*interval '1 minute',
      clock_timestamp() FROM ma11_latest`,
    [fixture.ids.org,fixture.ids.active,fixture.ids.lmMember]);
  await migration.query(`INSERT INTO public.guest_ratings
    (organization_id,location_id,valet_session_id,rating,rated_at)
    SELECT $1,$2,id,5,
      clock_timestamp()-interval '10 minutes'+ordinal*interval '1 minute'
    FROM ma11_latest`,[fixture.ids.org,fixture.ids.active]);
  await migration.query(`INSERT INTO public.guest_rating_comments
    (organization_id,location_id,valet_session_id,comment_text,state,
     retention_expires_at,notice_version)
    SELECT $1,$2,id,repeat('😀',1000),'PRESENT',
      clock_timestamp()+interval '30 days',1 FROM ma11_latest`,
    [fixture.ids.org,fixture.ids.active]);
  await migration.query("ANALYZE public.valet_sessions");
  await migration.query("ANALYZE public.guest_ratings");
  await migration.query("ANALYZE public.guest_rating_comments");
  const from = new Date(Date.now()-30*86400000).toISOString().slice(0,10);
  const to = new Date().toISOString().slice(0,10);
  const ca = [...fixture.ca.slice(0,7),from,to];
  const lm = [...fixture.lm.slice(0,7),from,to];
  const measurements = {};
  for (const [name, args, scope] of [
    ["CA",ca,null],["LM",lm,fixture.ids.active]]) {
    const legacyArgs=[fixture.ids.org,scope,from,to];
    const first = queryProof
      ? await measureMa11FirstConnection({
        pg,url:process.env.DATABASE_URL,scope:name,newSql,oldSql,
        args,legacyArgs,
      })
      : null;
    const expanded = first?.values.new ??
      (await runtime.query(newSql,args)).rows[0].value;
    const numeric = first?.values.old ??
      (await runtime.query(oldSql,legacyArgs)).rows[0].value;
    const stripped = {
      ...expanded,recentRatings:expanded.recentRatings.map(({comment,...row})=>row),
    };
    assert.deepEqual(stripped,numeric,name+" numeric parity");
    assert.equal(expanded.recentRatings.length,4,name+" latest four bounded");
    assert.ok(expanded.recentRatings.every(row =>
      typeof row.comment === "string" || row.comment === null));
    assert.ok(expanded.recentRatings.every(row =>
      !row.comment || Buffer.byteLength(row.comment,"utf8")<=4000));
    assert.equal(expanded.recentRatings.filter(row => row.comment !== null).length,
      4,name+" exactly four comments");
    // Warm-up excluded. Interleave/alternate ordering for 36 paired reads.
    for(let i=0;i<3;i++){
      await runtime.query(newSql,args);
      await runtime.query(oldSql,legacyArgs);
    }
    const latencies = [],oldLatencies=[];
    const payloads = [];
    for(let i=0;i<36;i++){
      for(const kind of i%2===0?["new","old"]:["old","new"]){
        const started=performance.now();
        const value=(await runtime.query(
          kind==="new"?newSql:oldSql,
          kind==="new"?args:legacyArgs)).rows[0].value;
        const elapsed=performance.now()-started;
        if(kind==="new"){latencies.push(elapsed);payloads.push(bytes(value));}
        else oldLatencies.push(elapsed);
      }
    }
    const functionPlan = await plan(runtime,newSql,args);
    const legacyPlan = await plan(runtime,oldSql,legacyArgs);
    const boundedInnerPlan=await innerExplain(scope,fixture.ids.org,from,to);
    measurements[name] = {
      calls: latencies.length, p50Ms: percentile(latencies,.5),
      p95Ms: percentile(latencies,.95), maxMs: round(Math.max(...latencies)),
      firstWarmMs: round(latencies[0]), projectionBytes: bytes(expanded),
      legacyBytes: bytes(numeric), maxMeasuredBytes: Math.max(...payloads),
      legacyCalls:oldLatencies.length,
      legacyP50Ms:percentile(oldLatencies,.5),
      legacyP95Ms:percentile(oldLatencies,.95),
      legacyMaxMs:round(Math.max(...oldLatencies)),
      p95DeltaMs:round(percentile(latencies,.95)-percentile(oldLatencies,.95)),
      eligibleCompletedVisits: expanded.eligibleCompletedVisits,
      ratedVisits: expanded.ratedVisits, parity: true,
      functionPlan,legacyPlan,boundedInnerPlan,
      latestComments: expanded.recentRatings.filter(row => row.comment !== null).length,
      ...(first ? {
        firstConnection: first.firstConnection,
        warmWindow: summarizeMa11LatencyWindow({
          scope:name, phase:"warmed_interleaved",
          newMs:latencies, legacyMs:oldLatencies,
        }),
      } : {}),
    };
  }
  // Force one revoker-first transaction to show bounded NOWAIT lock failure.
  await migration.query("BEGIN");
  let lockFailureCode, lockElapsedMs;
  try {
    await migration.query(
      "UPDATE public.organization_memberships SET status=status WHERE id=$1",
      [fixture.ids.lmMember]);
    const started=performance.now();
    try {await runtime.query(newSql,lm);}
    catch(error){lockFailureCode=error.code;}
    lockElapsedMs=round(performance.now()-started);
  } finally {await migration.query("ROLLBACK");}
  assert.equal(lockFailureCode,"55P03","revoker-first NOWAIT");
  assert.ok(lockElapsedMs < 2000,"bounded lock timeout");
  const nested = queryProof
    ? await captureOwnedMa11NestedPlans({
      pg,env:process.env,newSql,ca,lm,
    }) : null;
  console.log("MA11_EVIDENCE "+JSON.stringify({
    verdict:"PASS", postgresMajor:17,from,to,highVolumeInserted:added,
    highVolumeRated:added*4/5, scopes:measurements,
    lockContention:{code:lockFailureCode,elapsedMs:lockElapsedMs},
    ...(nested ? {actualNestedPlans:nested} : {}),
    caveat:"EXPLAIN function Result node hides PL/pgSQL internal child statement plans",
  }));
} catch(error) {
  // No SQL, server log lines, query parameters, credential URLs or comment
  // text may escape the test-only worker into terminal or CI evidence.
  const code=typeof error?.code==="string" &&
    /^[0-9A-Z_]{1,30}$/u.test(error.code)?error.code:"ASSERT";
  console.error("MA11_FAILURE "+JSON.stringify({code}));
  process.exitCode=1;
} finally {
  await runtime.end().catch(()=>{});
  await migration.end().catch(()=>{});
}
