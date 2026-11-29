import process from "node:process";
import console from "node:console";
import { setTimeout, clearTimeout } from "node:timers";
// MA-11: one fresh, owner-attested PostgreSQL 17, official migrations and P5_TEST.
// Never uses an existing database, production credentials or RELEASE stage.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, URL } from "node:url";
import {
  assertLocalDocker,bootstrapOwnedDatabase,createOwnedPg17,removeOwnedContainer,
} from "./issue463-browser-proof-docker.mjs";
import {
  createP7Credentials,newP7Passwords,provisionP7,
} from "./issue463-browser-proof-bootstrap.mjs";
import { assertMigrationTarget } from "./issue463-browser-proof-migration.mjs";

const root=resolve(dirname(fileURLToPath(import.meta.url)),"../../..");
const explicit="I_OWN_DISPOSABLE_MA11";
const foreignSecrets=[
  "DATABASE_URL","MIGRATION_DATABASE_URL","STAFF_AUTH_WRITER_DATABASE_URL",
  "MFA_WRITER_DATABASE_URL","MANAGEMENT_WRITER_DATABASE_URL",
  "RATING_FEEDBACK_APPROVER_DATABASE_URL",
  "RATING_FEEDBACK_EXECUTOR_DATABASE_URL",
  "ISSUE463_MA11_ADMIN_DATABASE_URL",
  "ANTI_ABUSE_SQL_PROOF_SECRET_B64URL",
  "ANTI_ABUSE_HMAC_SECRET_B64URL",
  "MFA_ACTIVITY_PROOF_SECRET_B64URL",
];
const cmd=(args)=>execFileSync("git",args,{
  cwd:root,encoding:"utf8",timeout:20000,windowsHide:true,
}).trim();
const state={interrupted:false,stopChild:null,child:null};
const interrupt=()=>{state.interrupted=true;state.stopChild?.();};
function assertEntry() {
  if (process.env.ISSUE463_MA11_QUERY_PROOF !== undefined &&
      process.env.ISSUE463_MA11_QUERY_PROOF !== "ENABLE_OWNED_NESTED") {
    throw new Error("MA11 query-only mode is not explicitly enabled.");
  }
  if(process.env.ISSUE463_MA11_DISPOSABLE!==explicit ||
     process.env.NODE_ENV==="production" || process.env.CI!==undefined ||
     process.env.GITHUB_ACTIONS!==undefined ||
     ["DOCKER_HOST","DOCKER_CONTEXT","DOCKER_CONFIG"].some(x=>process.env[x]!==undefined) ||
     foreignSecrets.some(x=>process.env[x]!==undefined)) {
    throw new Error("MA11 refuses non-disposable execution or inherited database secrets.");
  }
  const rev=cmd(["rev-parse","HEAD"]);
  if(!/^[a-f0-9]{40}$/.test(rev) ||
     process.env.ISSUE463_MA11_EXPECTED_COMMIT!==rev ||
     cmd(["status","--porcelain"])!=="") {
    throw new Error("MA11 requires clean exact committed candidate.");
  }
  const count=readdirSync(resolve(root,"packages/database/prisma/migrations"),
    {withFileTypes:true}).filter(x=>x.isDirectory()).length;
  assert.equal(count,157,"expected exact 157 official migrations");
  assertLocalDocker();
  return {rev,count};
}
async function workload(env) {
  return new Promise((resolveResult,reject)=>{
    const child=spawn(process.execPath,[
      "packages/database/scripts/issue463-ma11-workload.mjs",
    ],{cwd:root,env,stdio:["ignore","pipe","pipe"],windowsHide:true});
    state.child=child;
    let stdout="",stderr="",settled=false,outputExceeded=false;
    const stop=()=>{
      if(child.pid && child.exitCode===null){
        if(process.platform==="win32"){
          try{execFileSync("taskkill",["/PID",String(child.pid),"/T","/F"],
            {stdio:"ignore",timeout:5000,windowsHide:true});}catch { /* Child exit is checked before accepting a receipt. */ }
        }else child.kill("SIGTERM");
      }
    };
    state.stopChild=stop;
    const timer=setTimeout(()=>{state.interrupted=true;stop();},240000);
    child.stdout.on("data",x=>{
      stdout+=x.toString();
      if(stdout.length>200000){
        outputExceeded=true;
        stdout=stdout.slice(-200000);
      }
    });
    child.stderr.on("data",x=>{stderr=(stderr+x.toString()).slice(-5000);});
    const finish=(code)=>{
      if(settled)return;
      settled=true;clearTimeout(timer);state.stopChild=null;state.child=null;
      const receipt=stdout.split(/\r?\n/u).find(x=>x.startsWith("MA11_EVIDENCE "));
      if(code===0 && receipt && !state.interrupted && !outputExceeded){
        try {
          const parsed=JSON.parse(receipt.slice("MA11_EVIDENCE ".length));
          if(parsed.verdict!=="PASS")throw Error();
          return resolveResult(parsed);
        } catch {/* fail closed below */ }
      }
      const failure=stderr.match(/MA11_FAILURE \{"code":"([A-Z0-9_]+)"/u)?.[1];
      reject(new Error("MA11 workload did not pass: exit="+code+
        " code="+(failure??"UNKNOWN")));
    };
    child.once("error",()=>finish("SPAWN"));
    child.once("close",finish);
  });
}
async function main(){
  const candidate=assertEntry();
  const queryProof=process.env.ISSUE463_MA11_QUERY_PROOF==="ENABLE_OWNED_NESTED";
  const owner=randomBytes(16).toString("hex");
  const passwords=newP7Passwords();
  let allocated,receipt;
  process.on("SIGINT",interrupt);
  process.on("SIGTERM",interrupt);
  try{
    const target=await createOwnedPg17(owner,passwords.postgres,
      value=>{allocated=value;},queryProof?{ma11Nested:true}:undefined);
    const database=await bootstrapOwnedDatabase(target,owner,passwords);
    const configured=createP7Credentials(root,owner,{
      ...target,candidate:candidate.rev,systemId:database.systemId,
    },database.database,passwords);
    const env=configured.env;
    assert.equal(await assertMigrationTarget(root,env,false),candidate.count);
    await provisionP7(root,env,state);
    if(state.interrupted)throw new Error("MA11 interrupted before workload.");
    const adminUrl=new URL(env.MIGRATION_DATABASE_URL);
    adminUrl.username="postgres";
    adminUrl.password=passwords.postgres;
    const measured=await workload({
      ...env,RATING_FEEDBACK_STAGE:"P5_TEST",
      ...(queryProof?{
        ISSUE463_MA11_QUERY_PROOF:"ENABLE_OWNED_NESTED",
        ISSUE463_MA11_ADMIN_DATABASE_URL:adminUrl.toString(),
      }:{}),
    });
    receipt={
      ...measured,candidate:candidate.rev,
      image:"sha256:ab20e934b27ba3ff927c1b4c9ff8cf6c32f315f743efe68dd3441182a87fb085",
      migrations:candidate.count,stage:"P5_TEST",released:false,
      systemId:database.systemId,database:database.database,
    };
  }finally{
    try {
      if(allocated?.id)removeOwnedContainer(allocated,owner);
    } finally {
      process.off("SIGINT",interrupt);
      process.off("SIGTERM",interrupt);
    }
  }
  if(!receipt)throw new Error("MA11 missing measured receipt.");
  console.log((queryProof?"MA11_QUERY_FINAL ":"MA11_FINAL ")+
    JSON.stringify({...receipt,cleanup:"VERIFIED"}));
}
main().catch(error=>{
  console.error("MA11_BLOCKED "+(
    error.message.startsWith("MA11")?" "+error.message:" protected setup step failed"));
  process.exitCode=1;
});
