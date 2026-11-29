import { runHarnessCommand } from "./command-runner.mjs";
import { acquireInvocationLease } from "./invocation-lease.mjs";
import { ISSUE215_PROJECT } from "./issue215-test-manifest.mjs";

const packageKind = process.argv[2] === "--package" ? process.argv[3] : undefined;
if (process.argv[2] === "--package" &&
    (process.argv.length !== 4 || !["api", "database"].includes(packageKind)))
  throw new Error("Usage: run-root-tests.mjs --package <api|database>.");

const postgresOnly = process.argv.includes("--postgres-only");
const nonPostgresOnly = process.argv.includes("--non-postgres-only");
if (postgresOnly && nonPostgresOnly)
  throw new Error("Choose at most one root test lane selector.");

const results = [];
const lease = nonPostgresOnly
  ? { release: async () => {} }
  : await acquireInvocationLease(packageKind ? `${packageKind}-package-tests` : "root-tests", {
      selectedProjects: packageKind === "api" ? [] : [ISSUE215_PROJECT],
    });
try {
  if (packageKind) {
    for (const lane of ["non-postgres", "postgres"]) {
      results.push(await runHarnessCommand(["run", `test:${lane}`], { label: `${packageKind}:${lane}` }));
    }
  } else if (!postgresOnly) {
    // Keep the heavyweight pure, API and database suites within one bounded
    // process budget. Their results still aggregate even if one lane fails.
    results.push(
      await runHarnessCommand(
        [
          "turbo", "run", "test", "--concurrency=1",
          "--filter=!@valet/api", "--filter=!@valet/database",
        ],
        { label: "root:pure-turbo" },
      ),
    );
    results.push(
      await runHarnessCommand(["--filter", "@valet/api", "test:non-postgres"], {
        label: "api:non-postgres",
      }),
    );
    results.push(
      await runHarnessCommand(["--filter", "@valet/database", "test:non-postgres"], {
        label: "database:non-postgres",
      }),
    );
  }

  if (!packageKind && !nonPostgresOnly) {
    results.push(
      await runHarnessCommand(["--filter", "@valet/api", "test:postgres"], {
        label: "api:postgres",
      }),
    );
    results.push(
      await runHarnessCommand(
        ["--filter", "@valet/database", "test:postgres"],
        {
          label: "database:postgres",
        },
      ),
    );
  }
} finally {
  await lease.release();
}

if (results.some((result) => result.code !== 0)) process.exitCode = 1;
