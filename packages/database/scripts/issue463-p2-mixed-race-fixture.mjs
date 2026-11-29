// Fresh synthetic visits in the already-attested P7 PG17. Never prod data.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";

const secret = prefix => prefix + randomBytes(32).toString("base64url");
export async function seedMixedRaceFixture(migrator, approver) {
  const organizationId=randomUUID(),locationId=randomUUID();
  const user=randomUUID(),member=randomUUID();
  await migrator.query("BEGIN");
  try {
    await migrator.query(`INSERT INTO public.organizations
      (id,name,status,timezone,updated_at)
      VALUES($1,'Issue463 mixed race fixture','ACTIVE','UTC',clock_timestamp())`,
    [organizationId]);
    await migrator.query(`INSERT INTO public.organization_subscriptions
      (organization_id,plan_code,status,dashboard_access_enabled,
       report_exports_enabled,basic_branding_enabled)
      VALUES($1,'TEST','ACTIVE',true,false,false)`,[organizationId]);
    await migrator.query(`INSERT INTO public.locations
      (id,organization_id,name,code,address_text,timezone,currency,status,updated_at)
      VALUES($1,$2,'Issue463 race',$3,'Synthetic','UTC','JOD','ACTIVE',clock_timestamp())`,
    [locationId,organizationId,locationId]);
    await migrator.query(`INSERT INTO public.users
      (id,email,password_hash,status,updated_at)
      VALUES($1,$2,'synthetic-test-only','ACTIVE',clock_timestamp())`,
    [user, user+"@issue463.invalid"]);
    await migrator.query(`INSERT INTO public.organization_memberships
      (id,organization_id,user_id,role,status,updated_at)
      VALUES($1,$2,$3,'VALET_EMPLOYEE','ACTIVE',clock_timestamp())`,
    [member,organizationId,user]);
    await migrator.query(`INSERT INTO public.guest_location_privacy
      (organization_id,location_id,revision) VALUES($1,$2,1)`,
    [organizationId,locationId]);
    await migrator.query(`INSERT INTO public.guest_privacy_publications
      (organization_id,location_id,version,en_text,ar_text)
      VALUES($1,$2,1,'Synthetic race notice','إشعار تجريبي')`,
    [organizationId,locationId]);
    await migrator.query(`UPDATE public.guest_location_privacy
      SET published_version=1 WHERE organization_id=$1 AND location_id=$2`,
    [organizationId,locationId]);
    await migrator.query("COMMIT");
  } catch(error) {
    await migrator.query("ROLLBACK");
    throw error;
  }
  const notice=await approver.query(`SELECT
    public.approve_guest_rating_comment_notice($1::uuid,$2::uuid,1,$3::uuid) AS outcome`,
  [organizationId,locationId,randomUUID()]);
  assert.equal(notice.rows[0]?.outcome,"APPROVED","synthetic notice approval");

  async function visit() {
    const id=randomUUID(),vehicle=randomUUID();
    const bearer=secret(""),browser=secret("vgb1."),enrollment=secret("vge1.");
    await migrator.query(`INSERT INTO public.vehicles
      (id,organization_id,temporary_descriptor,updated_at)
      VALUES($1,$2,'Synthetic mixed-credential',clock_timestamp())`,
    [vehicle,organizationId]);
    await migrator.query(`INSERT INTO public.valet_sessions
      (id,organization_id,location_id,vehicle_id,state,checked_in_by_membership_id,
       customer_access_token_hash,customer_access_expires_at,
       customer_access_generation,completed_at,created_at,updated_at)
      VALUES($1,$2,$3,$4,'COMPLETED',$5,public.guest_browser_hash_secret($6),
       clock_timestamp()+interval '1 hour',1,
       clock_timestamp()-interval '1 minute',
       clock_timestamp()-interval '2 minutes',clock_timestamp())`,
    [id,organizationId,locationId,vehicle,member,bearer]);
    // Deliberate dual-active *test-only* transition state. The normal exchange
    // consumes bearer; this fixture tests the common rating lock if two
    // supported SQL ABIs both arrive authorized during staged overlap.
    const enrolled=await migrator.query(`INSERT INTO public.guest_browser_enrollments
      (enrollment_token_hash,browser_session_token_hash,expires_at,
       valet_session_id,credential_generation,exchanged_at)
      VALUES(public.guest_browser_hash_secret($1),
       public.guest_browser_hash_secret($2),clock_timestamp()+interval '30 minutes',
       $3,1,clock_timestamp()) RETURNING id`,
    [enrollment,browser,id]);
    await migrator.query(`INSERT INTO public.guest_browser_sessions
      (valet_session_id,credential_generation,enrollment_id,token_hash)
      VALUES($1,1,$2,public.guest_browser_hash_secret($3))`,
    [id,enrolled.rows[0].id,browser]);
    return {id,bearer,browser};
  }
  return { organizationId,locationId,visit };
}
