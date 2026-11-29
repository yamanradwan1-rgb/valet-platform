import {
  feedbackRoles,feedbackRoutines,resolveFeedbackStage,
} from "./rating-feedback-stage-contract.mjs";
import {
  readRatingFeedbackGrantStage,assertRatingFeedbackTransition,
} from "./rating-feedback-provision-state.mjs";
import {verifyRatingFeedbackAcl} from "./rating-feedback-acl-verifier.mjs";
import {
  lockOptionCBoundary,assertSameCutoverTransaction,
} from "./option-c-protected-cutover-state.mjs";
import {verifyMigrationConnectionTls} from "./database-connection-policy.mjs";

async function formatted(client,statement,values){
  const placeholders=values.map((_,i)=>`$${i+2}::text`).join(",");
  const output=await client.query(
    `SELECT pg_catalog.format($1,${placeholders}) AS sql`,
    [statement,...values]);
  if(output.rowCount!==1||typeof output.rows[0]?.sql!=="string")
    throw Error("Rating feedback safe SQL formatting failed.");
  await client.query(output.rows[0].sql);
}

const defaults=Object.freeze({
  lockBoundary:lockOptionCBoundary,
  assertSameTransaction:assertSameCutoverTransaction,
  readStage:readRatingFeedbackGrantStage,
  verifyAcl:verifyRatingFeedbackAcl,
  formatted,
});

async function grantOwned(client,role,grants,executeFormatted){
  await client.query(`SET LOCAL ROLE ${role}`);
  try{
    for(const [signature,grantee] of grants){
      await executeFormatted(client,
        `GRANT EXECUTE ON FUNCTION ${signature} TO %I`,[grantee]);
    }
  }finally{
    await client.query("RESET ROLE");
  }
}

async function grantP2(client,context,passwords,executeFormatted){
  const {migrationRole:M,runtimeRole:R}=context;
  const {reader:F,privacy:P,approver:A,executor:E}=feedbackRoles;
  const f=feedbackRoutines;
  for(const [role,password] of [
    [A,passwords.approverPassword],[E,passwords.executorPassword]]){
    if(typeof password!=="string"||password.length<1)
      throw Error("Rating feedback operator credential missing.");
    await executeFormatted(client,"ALTER ROLE %I WITH LOGIN PASSWORD %L",[
      role,password,
    ]);
  }
  // The migrated Guest definer functions are already owned by the trusted M.
  for(const signature of [f.guestBearer4,f.guestBrowser4]){
    await executeFormatted(client,
      `GRANT EXECUTE ON FUNCTION ${signature} TO %I`,[R]);
  }
  await grantOwned(client,F,[[f.phase,R]],executeFormatted);
  await grantOwned(client,P,[
    [f.approveNotice,A],[f.revokeNotice,A],[f.approveDisposition,A],
    [f.applyDisposition,E],[f.expire,E],
  ],executeFormatted);
  if(M===R)throw Error("Rating feedback credential separation lost.");
}

async function grantP5(client,context,executeFormatted){
  const {runtimeRole:R}=context;
  const {reader:F,sessionLocker:S}=feedbackRoles;
  await grantOwned(client,S,[
    [feedbackRoutines.staffLocker,F],
  ],executeFormatted);
  await grantOwned(client,F,[
    [feedbackRoutines.projection,R],
  ],executeFormatted);
}

// No connect, no production release path. Caller must provide a protected
// migration connection after independent local target attestation.
export async function runRatingFeedbackProvisionTransaction(
  client,requested,dependencies=defaults){
  if(requested.stage==="RELEASE")
    throw Error("Rating feedback separate Owner release not authorized.");
  if(!["PREPARE","P2_TEST","P5_TEST"].includes(requested.stage))
    throw Error("Rating feedback explicit provisioning stage is required.");
  await client.query("BEGIN");
  try{
    await client.query("SET LOCAL lock_timeout='2s'");
    const boundary=await dependencies.lockBoundary(client,requested.migrationRole);
    const context=resolveFeedbackStage({
      ...requested,phase:boundary.phase,
    });
    await dependencies.assertSameTransaction(
      client,requested.migrationRole,boundary);
    const before=await dependencies.readStage(client,context.runtimeRole);
    assertRatingFeedbackTransition(before,context.stage);
    await dependencies.verifyAcl(client,{
      ...context,stage:before,boundary,disposable:context.disposable,
    });
    if(before!==context.stage){
      if(context.stage==="P2_TEST"){
        await grantP2(client,context,requested,dependencies.formatted);
      }else{
        await grantP5(client,context,dependencies.formatted);
      }
    }
    if(before!==context.stage)
      await dependencies.verifyAcl(client,{...context,boundary});
    await dependencies.assertSameTransaction(
      client,requested.migrationRole,boundary);
    await client.query("COMMIT");
    return Object.freeze({
      phase:boundary.phase,stage:context.stage,replayed:before===context.stage,
    });
  }catch(error){
    try{await client.query("ROLLBACK");}catch{ /* Preserve primary error. */ }
    throw error;
  }
}

async function attestReleaseTarget(client,requested){
  await verifyMigrationConnectionTls(client,"production");
  const result=await client.query(
    `SELECT current_database() AS database,current_user AS principal,
       session_user AS login,pg_catalog.pg_is_in_recovery() AS recovery,
       current_setting('server_version_num')::integer AS version,
       system_identifier::text AS system_id,
       r.rolsuper,r.rolinherit,r.rolcreaterole,r.rolreplication,r.rolbypassrls,
       d.datdba=r.oid AS owns_database
     FROM pg_catalog.pg_control_system()
     JOIN pg_catalog.pg_roles r ON r.rolname=current_user
     JOIN pg_catalog.pg_database d ON d.datname=current_database()`);
  const row=result.rows[0];
  if(result.rowCount!==1 || row.database!==requested.expectedDatabase ||
    row.system_id!==requested.expectedSystemIdentifier ||
    row.principal!==requested.migrationRole || row.login!==requested.migrationRole ||
    row.recovery!==false || row.version<170000 || row.version>=180000 ||
    row.owns_database!==true || row.rolcreaterole!==true ||
    [row.rolsuper,row.rolinherit,row.rolreplication,row.rolbypassrls].some(x=>x!==false))
    throw Error("Rating feedback RELEASE target attestation failed.");
}

// Internal primitive. The production coordinator must supply an independently
// authenticated admission verifier; the disposable CLI cannot call this path.
// No test-stage transition
// or ambiguous active grant matrix is accepted as proof of production release.
export async function runRatingFeedbackReleaseTransaction(
  client,requested,verifyReleaseAdmission,dependencies=defaults){
  requested=Object.freeze({...requested});
  if(requested.stage!=="RELEASE" || requested.installed!=="P5" ||
    requested.disposable!==false || requested.releaseApproved!==true ||
    typeof verifyReleaseAdmission!=="function" ||
    !/^[a-zA-Z0-9_][a-zA-Z0-9_-]{0,62}$/u.test(requested.expectedDatabase??"") ||
    !/^\d{15,20}$/u.test(requested.expectedSystemIdentifier??"") ||
    !/^[0-9a-f]{40}$/u.test(requested.releaseRevision??""))
    throw Error("Rating feedback RELEASE requires an attested target and qualified admission verifier.");
  await client.query("BEGIN");
  try{
    await client.query("SET LOCAL lock_timeout='2s'");
    await attestReleaseTarget(client,requested);
    const boundary=await dependencies.lockBoundary(client,requested.migrationRole);
    const context=resolveFeedbackStage({...requested,phase:boundary.phase});
    await dependencies.assertSameTransaction(client,context.migrationRole,boundary);
    const before=await dependencies.readStage(client,context.runtimeRole);
    if(before!=="PREPARE")
      throw Error("Rating feedback RELEASE requires dormant PREPARE; active or ambiguous grants require reconciliation.");
    await dependencies.verifyAcl(client,{...context,stage:"PREPARE",boundary});
    // The callback validates already obtained operational evidence for this exact
    // target/revision. It may check migration metadata on this connection but
    // must never mutate SQL, acquire grants or use fixture proof in production.
    const admitted=await verifyReleaseAdmission(Object.freeze({
      database:requested.expectedDatabase,systemIdentifier:requested.expectedSystemIdentifier,
      revision:requested.releaseRevision,migrationRole:context.migrationRole,
      runtimeRole:context.runtimeRole,
    }));
    if(admitted!==true)throw Error("Rating feedback RELEASE admission was not verified.");
    await dependencies.assertSameTransaction(client,context.migrationRole,boundary);
    await grantP2(client,context,requested,dependencies.formatted);
    await grantP5(client,context,dependencies.formatted);
    await dependencies.verifyAcl(client,{...context,releaseApproved:true,boundary});
    await dependencies.assertSameTransaction(client,context.migrationRole,boundary);
    await client.query("COMMIT");
    return Object.freeze({phase:"PROTECTED",stage:"RELEASE"});
  }catch(error){
    try{await client.query("ROLLBACK");}catch{ /* Preserve primary error. */ }
    throw error;
  }
}
