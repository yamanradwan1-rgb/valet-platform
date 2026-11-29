import {createPublicKey,verify} from "node:crypto";
import {readFileSync,statSync} from "node:fs";

const fields=[
  "version","database","systemIdentifier","revision","migrationRole","runtimeRole",
  "migrationDigest","ledgerId","ledgerEpoch","checkpointDigest",
  "providerEvidenceDigest","restoreEvidenceDigest","noticeEvidenceDigest",
  "operatorEvidenceDigest","backupEvidenceDigest","drainEvidenceDigest",
  "ownerApprovalId","issuedAt","validUntil",
];
const digests=fields.filter(key=>key.endsWith("Digest"));
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const hex=/^[0-9a-f]{64}$/u;
const exact=(object,keys)=>object!==null && typeof object==="object" &&
  !Array.isArray(object) && Object.keys(object).sort().join("|")===[...keys].sort().join("|");
const instant=value=>typeof value==="string" && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString()===value;
const denied=()=>{throw Error("Rating feedback release receipt is invalid, stale or does not bind the target.");};

export function releaseReceiptPayload(receipt){
  if(!exact(receipt,fields)||receipt.version!==1 ||
    !digests.every(key=>typeof receipt[key]==="string"&&hex.test(receipt[key])&&
      receipt[key]!=="0".repeat(64)) ||
    !["ledgerId","ledgerEpoch","ownerApprovalId"].every(key=>
      typeof receipt[key]==="string"&&uuid.test(receipt[key])) ||
    !["database","systemIdentifier","revision","migrationRole","runtimeRole"]
      .every(key=>typeof receipt[key]==="string"&&receipt[key].length>0) ||
    !instant(receipt.issuedAt)||!instant(receipt.validUntil))denied();
  return JSON.stringify(["vaylet-rating-feedback-release-receipt-v1",...fields.map(k=>receipt[k])]);
}

// Independently trusted Ed25519 operator signature. This authenticates an
// attestation to completed operational checks; it does not claim to perform
// provider or restore qualification itself. No unsigned environment switch.
export function verifyRatingFeedbackReleaseReceipt(envelope,publicKey,binding,now=Date.now()){
  if(!exact(envelope,["receipt","signature"]) ||
    typeof envelope.signature!=="string" ||
    !/^[A-Za-z0-9_-]{86}$/u.test(envelope.signature))denied();
  const {receipt,signature}=envelope;
  const payload=releaseReceiptPayload(receipt);
  const key=createPublicKey(publicKey);
  if(key.asymmetricKeyType!=="ed25519" ||
    !verify(null,Buffer.from(payload),key,Buffer.from(signature,"base64url")))denied();
  if(!["database","systemIdentifier","revision","migrationRole","runtimeRole","migrationDigest"]
    .every(k=>receipt[k]===binding[k]) ||
    Date.parse(receipt.issuedAt)>now || Date.parse(receipt.validUntil)<=now ||
    Date.parse(receipt.validUntil)-Date.parse(receipt.issuedAt)>30*60*1000)denied();
  return Object.freeze({...receipt});
}

export function readRatingFeedbackReleaseReceipt(config,binding){
  if(statSync(config.receiptFile).size>16384||statSync(config.trustKeyFile).size>8192)denied();
  return verifyRatingFeedbackReleaseReceipt(
    JSON.parse(readFileSync(config.receiptFile,"utf8")),
    readFileSync(config.trustKeyFile,"utf8"),binding);
}
