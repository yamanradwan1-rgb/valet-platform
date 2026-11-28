import { seedIssue463Browser } from "./issue463-browser-seed";
import type { acquireIssue463BrowserTarget } from "./issue463-browser-target";

type Target = Awaited<ReturnType<typeof acquireIssue463BrowserTarget>>;

/** Exact frozen content and civil dates; real visit identifiers remain UUIDs. */
export const issue463FrozenVisualPeriod = {
  from: "2026-11-01", to: "2026-11-26",
} as const;
export const issue463FrozenVisualLocation = "VAYLET Test — Irbid";

const frozenRatings = [
  {
    completed: "2026-11-13T12:00:00Z", rated: "2026-11-13T15:00:00Z",
    comment: "Excellent service. The staff were professional and my car was ready quickly.",
  },
  { completed: "2026-11-13T11:00:00Z", rated: "2026-11-13T14:00:00Z", comment: null },
  {
    completed: "2026-11-12T12:00:00Z", rated: "2026-11-12T15:00:00Z",
    comment: "خدمة ممتازة وسرعة في استلام السيارة.\nشكراً لفريق العمل.",
  },
  { completed: "2026-11-07T12:00:00Z", rated: "2026-11-07T15:00:00Z", comment: null },
  { completed: "2026-11-06T12:00:00Z", rated: null, comment: null },
] as const;

/**
 * Isolated authentic PostgreSQL cohort for the Management visual lane.
 * A separate Guest visual tenant renders freshly completed, unused visits.
 * This fixture never modifies the existing HTTP/E2E tenant or its visits.
 */
export async function seedIssue463VisualFixture(target: Target) {
  const tenant = await seedIssue463Browser(target);
  const visits: { id: string; token: string }[] = [];
  for (let index = 0; index < frozenRatings.length; index++) {
    visits.push(await tenant.completedVisit());
  }
  async function prepareDashboardCohort() {
    const client = target.client;
    await client.query("BEGIN");
    try {
      const organization = await client.query(
        "UPDATE public.organizations SET name='VAYLET Test',updated_at=clock_timestamp() WHERE id=$1",
        [tenant.organizationId],
      );
      const location = await client.query(
        "UPDATE public.locations SET name=$1,updated_at=clock_timestamp() WHERE organization_id=$2 AND id=$3",
        [issue463FrozenVisualLocation, tenant.organizationId, tenant.locationId],
      );
      if (organization.rowCount !== 1 || location.rowCount !== 1) {
        throw Error("Issue463 visual tenant label scope mismatch.");
      }
      for (const [index, record] of frozenRatings.entries()) {
        const visit = visits[index];
        if (!visit) throw Error("Issue463 visual visit count changed.");
        const changed = await client.query(
          `UPDATE public.valet_sessions
           SET completed_at=$1::timestamptz,created_at=$1::timestamptz - interval '2 minutes',
               updated_at=clock_timestamp()
           WHERE id=$2 AND organization_id=$3 AND location_id=$4 AND state='COMPLETED'`,
          [record.completed, visit.id, tenant.organizationId, tenant.locationId],
        );
        if (changed.rowCount !== 1) {
          throw Error("Issue463 visual visit completion scope mismatch.");
        }
        if (record.rated === null) continue;
        const rating = await client.query(
          `INSERT INTO public.guest_ratings
             (organization_id,location_id,valet_session_id,rating,rated_at)
           VALUES ($1,$2,$3,5,$4::timestamptz)`,
          [tenant.organizationId, tenant.locationId, visit.id, record.rated],
        );
        if (rating.rowCount !== 1) throw Error("Issue463 visual rating insertion failed.");
        if (record.comment === null) continue;
        const child = await client.query(
          `INSERT INTO public.guest_rating_comments
             (organization_id,location_id,valet_session_id,comment_text,
              state,retention_expires_at,notice_version)
           VALUES ($1,$2,$3,$4,'PRESENT',$5::timestamptz+interval '30 days',1)`,
          [tenant.organizationId, tenant.locationId, visit.id, record.comment, record.rated],
        );
        if (child.rowCount !== 1) throw Error("Issue463 visual comment insertion failed.");
      }
      const count = await client.query<{
        eligible: number; rated: number; five: number; comments: number;
      }>(`SELECT
            (SELECT count(*)::integer FROM public.valet_sessions
             WHERE organization_id=$1 AND location_id=$2 AND state='COMPLETED') AS eligible,
            (SELECT count(*)::integer FROM public.guest_ratings
             WHERE organization_id=$1 AND location_id=$2 AND rating=5) AS rated,
            (SELECT count(*)::integer FROM public.guest_ratings
             WHERE organization_id=$1 AND location_id=$2 AND rating=5) AS five,
            (SELECT count(*)::integer FROM public.guest_rating_comments
             WHERE organization_id=$1 AND location_id=$2 AND state='PRESENT') AS comments`,
        [tenant.organizationId, tenant.locationId]);
      if (JSON.stringify(count.rows) !==
          JSON.stringify([{ eligible: 5, rated: 4, five: 4, comments: 2 }])) {
        throw Error("Issue463 frozen visual fixture cohort mismatch.");
      }
      const retention = await client.query<{ matches: number }>(
        `SELECT count(*)::integer AS matches
         FROM public.guest_rating_comments AS c
         JOIN public.guest_ratings AS r
           ON r.organization_id=c.organization_id
          AND r.location_id=c.location_id
          AND r.valet_session_id=c.valet_session_id
         WHERE c.organization_id=$1 AND c.location_id=$2
           AND c.state='PRESENT'
           AND c.retention_expires_at=r.rated_at+interval '30 days'`,
        [tenant.organizationId, tenant.locationId],
      );
      if (retention.rows[0]?.matches !== 2) {
        throw Error("Issue463 frozen visual comment retention differs from rated_at.");
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  }

  return {
    email: tenant.email, password: tenant.password,
    prepareDashboardCohort,
  };
}
