import pg from "pg";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {migrationClientConfig,verifyMigrationConnectionTls} from "./database-connection-policy.mjs";
import {verifyOptionCCutoverLogins} from "./option-c-cutover-login-verification.mjs";
import {readRatingFeedbackReleaseConfiguration} from "./rating-feedback-release-config.mjs";
import {readReleaseMigrationCatalog,assertReleaseMigrationHistory} from "./rating-feedback-release-history.mjs";
import {readRatingFeedbackReleaseReceipt} from "./rating-feedback-release-receipt.mjs";
import {runRatingFeedbackReleaseTransaction} from "./rating-feedback-provision-transaction.mjs";

export async function provisionRatingFeedbackRelease(env=process.env){
  const config=readRatingFeedbackReleaseConfiguration(env);
  const root=fileURLToPath(new URL("../../../",import.meta.url));
  const git=args=>execFileSync("git",args,{
    cwd:root,encoding:"utf8",timeout:10000,windowsHide:true,
    stdio:["ignore","pipe","pipe"],
  }).trim();
  if(git(["rev-parse","HEAD"])!==config.releaseRevision ||
    git(["status","--porcelain","--untracked-files=no"])!=="")
    throw Error("Rating feedback RELEASE requires the clean qualified source revision.");
  const catalog=readReleaseMigrationCatalog();
  const binding=Object.freeze({
    database:config.expectedDatabase,systemIdentifier:config.expectedSystemIdentifier,
    revision:config.releaseRevision,migrationRole:config.migrationRole,
    runtimeRole:config.runtimeRole,migrationDigest:catalog.digest,
  });
  // Authenticate evidence before connecting; validate again inside the locked
  // transaction so expiration or target changes cannot be ignored.
  readRatingFeedbackReleaseReceipt(config,binding);
  const connection=migrationClientConfig(config.optionC.migration,"production");
  await verifyOptionCCutoverLogins(config.optionC,connection,"production");
  const client=new pg.Client({...connection,connectionTimeoutMillis:5000,query_timeout:30000});
  try{
    await client.connect();
    await verifyMigrationConnectionTls(client,"production");
    await assertReleaseMigrationHistory(client,catalog);
    const result=await runRatingFeedbackReleaseTransaction(client,config,async actual=>{
      const scoped={...actual,migrationDigest:catalog.digest};
      readRatingFeedbackReleaseReceipt(config,scoped);
      await assertReleaseMigrationHistory(client,catalog);
      return true;
    });
    console.log("Rating feedback RELEASE: exact protected ACL committed.");
    return result;
  }finally{
    await client.end();
  }
}
