import { defineConfig } from "vitest/config";
// Only an attested disposable PG17, never ordinary test runner or production.
if (process.env.ISSUE463_BROWSER_QA!=="I_OWN_DISPOSABLE_463" ||
    process.env.NODE_ENV!=="test" || process.env.CI!==undefined)
  throw Error("Issue463 historical restore proof requires attested disposable PG17");
export default defineConfig({
  test: {
    include:["test/issue463-browser-historical-late.proof.ts"],
    pool:"forks",fileParallelism:false,maxWorkers:1,testTimeout:180000,
  },
});
