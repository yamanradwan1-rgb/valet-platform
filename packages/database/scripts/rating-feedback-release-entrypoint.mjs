import pg from "pg";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {migrationClientConfig,verifyMigrationConnectionTls} from "./database-connection-policy.mjs";
import {verifyOptionCCutoverLogins} from "./option-c-cutover-login-verification.mjs";
import {readRatingFeedbackReleaseConfiguration} from "./rating-feedback-release-config.mjs";
import {readReleaseMigrationCatalog,assertReleaseMigrationHistory} from "./rating-feedback-release-history.mjs";
import {runRatingFeedbackReleaseTransaction} from "./rating-feedback-provision-transaction.mjs";

export async function provisionRatingFeedbackRelease(env=process.env){
  const config=readRatingFeedbackReleaseConfiguration(env);
  const root=fileURLToPath(new URL("../../../",import.meta.url));
  const git=args=>execFileSync("git",args,{
    cwd:root,encoding:"utf8",timeout:10000,windowsHide:true,
    stdio:["ignore","pipe","pipe"],
  }).trim();
  if(git(["rev-parse","HEAD"])!==config.releaseRevision ||
    git(["status","--porcelain"])!=="")
    throw Error("Rating feedback RELEASE requires the clean qualified source revision.");
  const catalog=readReleaseMigrationCatalog();
  const connection=migrationClientConfig(config.optionC.migration,"production");
  await verifyOptionCCutoverLogins(config.optionC,connection,"production");
  const client=new pg.Client({...connection,connectionTimeoutMillis:5000,query_timeout:30000});
  try{
    await client.connect();
    await verifyMigrationConnectionTls(client,"production");
    await assertReleaseMigrationHistory(client,catalog);
    const result=await runRatingFeedbackReleaseTransaction(client,config,async actual=>{
      if(actual.database!==config.expectedDatabase ||
        actual.systemIdentifier!==config.expectedSystemIdentifier ||
        actual.revision!==config.releaseRevision ||
        actual.migrationRole!==config.migrationRole ||
        actual.runtimeRole!==config.runtimeRole)
        throw Error("Rating feedback release target binding changed.");
      await assertReleaseMigrationHistory(client,catalog);
      return true;
    });
    console.log("Rating feedback RELEASE: exact protected ACL committed.");
    return result;
  }finally{
    await client.end();
  }
}
