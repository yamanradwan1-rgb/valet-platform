// Issue #463 MA-08: actual location-local 23/25-hour cohorts and late rating.
import { createHash, randomBytes, randomUUID } from "node:crypto";

const paritySql = `SELECT public.management_rating_feedback_projection(
  $1::uuid,$2::uuid,$3::text,$4::timestamptz,$5::uuid,
  $6::uuid,$7::uuid,$8::date,$9::date) AS expanded,
  public.management_rating_analytics_projection(
  $6::uuid,$7::uuid,$8::date,$9::date) AS legacy`;
const reference = id => "VISIT-" + createHash("sha256").update(id).digest("hex").slice(0, 12).toUpperCase();
async function seedVisit(m, ids, location, completed, rating, ratedAt) {
  const vehicle = randomUUID();
  const visit = randomUUID();
  await m.query(`INSERT INTO public.vehicles
    (id,organization_id,temporary_descriptor,updated_at)
    VALUES($1,$2,'P7 DST synthetic',clock_timestamp())`, [vehicle, ids.org]);
  await m.query(`INSERT INTO public.valet_sessions
    (id,organization_id,location_id,vehicle_id,state,checked_in_by_membership_id,
     customer_access_token_hash,customer_access_expires_at,completed_at,updated_at)
    VALUES($1,$2,$3,$4,'COMPLETED',$5,public.guest_browser_hash_secret($6),
     clock_timestamp()+interval '1 hour',$7,clock_timestamp())`,
    [visit, ids.org, location, vehicle, ids.lmMember, randomBytes(32).toString("base64url"), completed]);
  if (rating !== null) {
    await m.query(`INSERT INTO public.guest_ratings
      (organization_id,location_id,valet_session_id,rating,rated_at)
      VALUES($1,$2,$3,$4,$5)`, [ids.org, location, visit, rating, ratedAt]);
  }
  return { ref: reference(visit), completed, rating, ratedAt, comment: null };
}
const periods = [
  { day: "2025-03-09", start: "2025-03-09T05:00:00.000Z", end: "2025-03-10T04:00:00.000Z", hours: 23 },
  { day: "2025-11-02", start: "2025-11-02T04:00:00.000Z", end: "2025-11-03T05:00:00.000Z", hours: 25 },
];
const offset = (iso, millis) => new Date(Date.parse(iso) + millis).toISOString();
function strip(expanded) {
  return { ...expanded, recentRatings: expanded.recentRatings.map(({ comment, ...row }) => row) };
}
export async function proveCohortBoundaries({ migration, reader, fixture, one, eq }) {
  const { ids, ca, lm } = fixture;
  await migration.query("UPDATE public.locations SET timezone='America/New_York' WHERE id=$1", [ids.active]);
  for (const { day, start, end, hours } of periods) {
    const label = "DST " + hours + "h";
    const bounds = await one(migration, `SELECT
      ($1::date::timestamp AT TIME ZONE 'America/New_York') start,
      (($1::date+1)::timestamp AT TIME ZONE 'America/New_York') finish`, [day]);
    eq([new Date(bounds.start).toISOString(), new Date(bounds.finish).toISOString()],
      [start, end], label + " actual PG17 zone bounds");
    const add = (location, completed, rating, ratedAt) =>
      seedVisit(migration, ids, location, completed, rating, ratedAt);
    // Excluded just before local midnight; its rating still lands on the selected day.
    await add(ids.active, offset(start, -1), 1, offset(start, 60000));
    const first = await add(ids.active, start, 3, offset(start, 60000));
    await add(ids.active, offset(start, 3600000), null, null);
    const late = await add(ids.active, offset(end, -1), 5, offset(end, 60000));
    await add(ids.active, end, 2, offset(end, 120000));
    // Same instant is inside the UTC location's day, but outside New York's.
    const utc = await add(ids.historical, offset(start, -1), 4, offset(start, 120000));
    for (const [actor, scope, expectedRows, metrics] of [
      [lm, ids.active, [late, first], [3, 2, "4.0000", "0.666667"]],
      [ca, null, [late, utc, first], [4, 3, "4.0000", "0.750000"]],
    ]) {
      const name = label + (scope === null ? " CA" : " LM");
      const params = [...actor.slice(0, 7), day, day];
      const { expanded, legacy } = await one(reader, paritySql, params);
      eq(strip(expanded), legacy, name + " exact numeric parity");
      eq([expanded.eligibleCompletedVisits, expanded.ratedVisits, expanded.averageRating,
        expanded.participationRate], metrics, name + " completed-at cohort metrics");
      eq(expanded.recentRatings.map(r => [r.visitReference, r.completedAt, r.ratedAt, r.rating, r.comment]),
        expectedRows.map(r => [r.ref, r.completed, r.ratedAt, r.rating, r.comment]),
        name + " exact inclusive/exclusive boundaries and late rated row");
      eq(expanded.recentRatings.map(r => r.locationTimezone),
        expectedRows.map(r => r === utc ? "UTC" : "America/New_York"), name + " location-local timezone");
    }
  }
}
