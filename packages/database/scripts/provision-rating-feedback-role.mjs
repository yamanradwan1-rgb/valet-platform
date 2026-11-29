// TEST stages keep their existing disposable-only contract. RELEASE has its
// separate production configuration, explicit owner opt-in and target attestation.
import "dotenv/config";
import pg from "pg";

import {
  migrationClientConfig,verifyMigrationConnectionTls,
} from "./database-connection-policy.mjs";
import {verifyOptionCCutoverLogins} from "./option-c-cutover-login-verification.mjs";
import {
  assertRatingFeedbackDisposableTarget,
  readRatingFeedbackProvisionConfiguration,
} from "./rating-feedback-provision-config.mjs";
import {
  runRatingFeedbackProvisionTransaction,
} from "./rating-feedback-provision-transaction.mjs";
import {provisionRatingFeedbackRelease} from "./rating-feedback-release-entrypoint.mjs";

async function main(){
  const c=readRatingFeedbackProvisionConfiguration();
  const database=migrationClientConfig(c.optionC.migration,process.env.NODE_ENV);
  await verifyOptionCCutoverLogins(c.optionC,database,process.env.NODE_ENV);
  const client=new pg.Client({
    ...database,connectionTimeoutMillis:5000,query_timeout:30000,
  });
  try{
    await client.connect();
    await verifyMigrationConnectionTls(client,process.env.NODE_ENV);
    await assertRatingFeedbackDisposableTarget(client,c);
    const result=await runRatingFeedbackProvisionTransaction(client,c);
    // No database/role/password/credential details emitted to logs.
    console.log(`Rating feedback ${result.stage}: ${result.replayed?
      "verified replay":"verified stage transition"}; phase ${result.phase}.`);
  }finally{
    await client.end();
  }
}

if(process.env.RATING_FEEDBACK_STAGE==="RELEASE")
  await provisionRatingFeedbackRelease();
else await main();
