// Exact old Nest HTTP ABI against one pre-rated disposable historical visit.
// Quota accounting may change; rating/visit/comment business rows must not.
/* global fetch, AbortSignal */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";

const visit = "00000000-0000-4000-8000-000000091006";
const oldToken = "T".repeat(43); // planted only by --before upgrade helper
const ratedAt = "2026-10-10T12:34:56.789Z";

async function businessSnapshot(client, phase) {
  const record = await client.query(
    "SELECT r.rating,r.rated_at,to_jsonb(r) AS rating_row," +
    "to_jsonb(s) AS visit_row FROM public.guest_ratings r " +
    "JOIN public.valet_sessions s ON s.id=r.valet_session_id " +
    "WHERE r.valet_session_id=$1", [visit]);
  assert.equal(record.rowCount, 1, "one exact historical visited rating");
  const original = record.rows[0];
  assert.equal(original.rating, 4, "historical numeric rating");
  assert.equal(original.rated_at.toISOString(), ratedAt,
    "historical immutable timestamp");
  const shape = {
    rating: original.rating, ratedAt: original.rated_at.toISOString(),
    ratingRow: original.rating_row, visitRow: original.visit_row,
  };
  if (phase === "after") {
    const comments = await client.query(
      "SELECT count(*)::integer AS count FROM public.guest_rating_comments " +
      "WHERE valet_session_id=$1", [visit]);
    assert.equal(comments.rows[0]?.count, 0,
      "old rating never acquires a new comment child");
    shape.comments = 0;
  } else {
    const missing = await client.query(
      "SELECT to_regclass('public.guest_rating_comments') AS child");
    assert.equal(missing.rows[0]?.child, null,
      "pre-upgrade historical DB has no comment table");
  }
  return shape;
}

async function postRating(origin, body) {
  const response = await fetch(origin + "/v1/guest/session/rating", {
    method: "POST", redirect: "manual",
    headers: {
      authorization: "Bearer " + oldToken,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  assert.equal(response.headers.get("cache-control"), "no-store",
    "old HTTP response never cacheable");
  const payload = await response.json();
  return { response, payload };
}

export async function verifyOldApiHttp(root, oldApi, migrationUrl, phase) {
  assert.ok(["before", "after"].includes(phase),
    "old HTTP test requires an exact migration stage");
  assert.equal(await oldApi.checkLive(), oldApi.pid,
    "same original process survives migration");
  const { Client } = createRequire(join(root, "packages/database/package.json"))("pg");
  const client = new Client({
    connectionString: migrationUrl, connectionTimeoutMillis: 5000,
  });
  try {
    await client.connect();
    const before = await businessSnapshot(client, phase);
    const allowed = await postRating(oldApi.origin, { rating: 4 });
    assert.equal(allowed.response.status, 200,
      "real old API 2arg idempotent HTTP replay");
    assert.deepEqual(allowed.payload, {
      rating: 4, ratedAt, valetSessionId: visit,
    }, "old API response shape unchanged");
    assert.deepEqual(await businessSnapshot(client, phase), before,
      "old idempotent HTTP replay made no business-row mutation");

    const denied = await postRating(oldApi.origin, {
      rating: 4, expectedValetSessionId: visit,
      comment: "Synthetic scoped client must fail against old API.",
    });
    assert.equal(denied.response.status, 400,
      "real new-client payload rejected by historical strict API");
    assert.equal(denied.payload?.code, "REQUEST_INVALID",
      "old controller rejects new client before submitting rating");
    assert.deepEqual(await businessSnapshot(client, phase), before,
      "scoped client rejection made no rating/visit/comment mutation");
    return { phase, status: "PASS", oldApiPid: oldApi.pid,
      legacyHttp: 200, scopedHttp: 400, ratingMutations: 0 };
  } finally { await client.end().catch(() => undefined); }
}
