// Separate explicit entrypoint for the exclusively authorized disposable
// MA11 query run. The original MA11 runner remains the default non-nested mode.
import process from "node:process";

if (process.env.ISSUE463_MA11_QUERY_PROOF !== undefined) {
  throw new Error("MA11 query profile must not be inherited.");
}
process.env.ISSUE463_MA11_QUERY_PROOF = "ENABLE_OWNED_NESTED";
await import("./run-issue463-ma11.mjs");
