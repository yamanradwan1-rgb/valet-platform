import { defineConfig } from "vitest/config";
// Pure in-memory signed-ledger unit tests; no DB, Docker or application startup.
export default defineConfig({
  test:{include:[
    "test/rating-disposition-ledger-history.test.ts",
    "test/rating-disposition-ledger-restore.test.ts",
    "test/issue463-historical-replay-interrupt.test.ts",
  ],pool:"forks",fileParallelism:false,maxWorkers:1,testTimeout:15000},
});
