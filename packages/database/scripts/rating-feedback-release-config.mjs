import {decodedDatabaseIdentity,parseRuntimeDatabaseUrlForProvisioning} from "./database-connection-policy.mjs";
import {readOptionCCutoverConfiguration} from "./option-c-protected-cutover-state.mjs";
import {feedbackRoles} from "./rating-feedback-stage-contract.mjs";
import {isAbsolute} from "node:path";

// Persistent production-mode targets have their own configuration. The
// disposable TEST entrypoint and its target allowlist remain untouched.
export function readRatingFeedbackReleaseConfiguration(env=process.env){
  if(env.NODE_ENV!=="production" || env.RATING_FEEDBACK_STAGE!=="RELEASE" ||
    env.RATING_FEEDBACK_INSTALLED!=="P5")
    throw Error("Rating feedback release requires production mode, RELEASE and P5.");
  const optionC=readOptionCCutoverConfiguration(env);
  const {migrationIdentity:M,runtimeIdentity:R}=optionC;
  if(env.RATING_FEEDBACK_ATTESTED_DATABASE!==M.database ||
    !/^\d{15,20}$/u.test(env.RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER??"") ||
    !/^[0-9a-f]{40}$/u.test(env.RATING_FEEDBACK_RELEASE_REVISION??"") ||
    !isAbsolute(env.RATING_FEEDBACK_RELEASE_RECEIPT_FILE??"") ||
    !isAbsolute(env.RATING_FEEDBACK_RELEASE_TRUST_KEY_FILE??""))
    throw Error("Rating feedback release requires explicit target, revision and signed receipt files.");
  const operators=[];
  for(const [key,role] of [
    ["RATING_FEEDBACK_APPROVER_DATABASE_URL",feedbackRoles.approver],
    ["RATING_FEEDBACK_EXECUTOR_DATABASE_URL",feedbackRoles.executor],
  ]){
    const identity=decodedDatabaseIdentity(parseRuntimeDatabaseUrlForProvisioning(env[key],key));
    if(identity.role!==role || identity.host!==M.host || identity.port!==M.port ||
      identity.database!==M.database)
      throw Error("Rating feedback release operator target or role mismatch.");
    operators.push(identity);
  }
  const identities=[M,R,...Object.values(optionC.writers),...operators];
  if(new Set(identities.map(x=>x.role)).size!==identities.length ||
    new Set(identities.map(x=>x.password)).size!==identities.length)
    throw Error("Rating feedback release requires independent credentials.");
  return Object.freeze({
    optionC,operators,stage:"RELEASE",installed:"P5",disposable:false,
    // Owner approval is authenticated by the receipt, not inferred from NODE_ENV.
    releaseApproved:true, migrationRole:M.role,runtimeRole:R.role,
    approverPassword:operators[0].password,executorPassword:operators[1].password,
    expectedDatabase:M.database,
    expectedSystemIdentifier:env.RATING_FEEDBACK_ATTESTED_SYSTEM_IDENTIFIER,
    releaseRevision:env.RATING_FEEDBACK_RELEASE_REVISION,
    receiptFile:env.RATING_FEEDBACK_RELEASE_RECEIPT_FILE,
    trustKeyFile:env.RATING_FEEDBACK_RELEASE_TRUST_KEY_FILE,
  });
}
