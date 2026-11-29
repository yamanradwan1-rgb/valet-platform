// Separate catalog receipt; the historical 16/20 assertion counts never change.
import process from "node:process";

export function createCatalogReplay({
  runProcess, catalogHelper, officialS04Key,
  officialRuntimeProvision, officialStaffWriter,
}) {
  async function catalog(stage, env, state, mixed) {
    const result = await runProcess("catalog ownership/readiness at " + stage,
      [process.execPath, catalogHelper, String(stage)],
      { ...env, ISSUE463_W20_MIXED: mixed ? "1" : "0" },
      state, 180000, true);
    let receipt;
    try { receipt = JSON.parse(result.stdout.trim()); }
    catch { throw Error("Issue463 W20 catalog missing JSON receipt at " + stage); }
    if (receipt.result !== "PASS" || receipt.stage !== String(stage) ||
        receipt.ownerContract !== "PASS" ||
        receipt.legacySqlReadiness !== "PASS" ||
        !/^[a-f0-9]{64}$/.test(receipt.catalogSha256 ?? "")) {
      throw Error("Issue463 W20 catalog ownership/readiness not proven at " + stage);
    }
    return { sha256:receipt.catalogSha256, inventory:receipt.inventory,
      durationMs:result.durationMs };
  }
  return async function proveIdempotentProvision(stage, env, state, mixed) {
    const initial = await catalog(stage, env, state, mixed);
    await officialS04Key(env, state, stage + " replay");
    const runtime = await officialRuntimeProvision(env, state, stage + " replay");
    const staff = mixed ? await officialStaffWriter(env, state, stage + " replay") :
      undefined;
    const replay = await catalog(stage, env, state, mixed);
    if (initial.sha256 !== replay.sha256 ||
        JSON.stringify(initial.inventory) !== JSON.stringify(replay.inventory)) {
      throw Error("Issue463 W20 role/ACL/ownership drift on official " +
        stage + " provisioning replay.");
    }
    return { result:"PASS", sha256:initial.sha256,
      catalogBeforeMs:initial.durationMs, catalogAfterMs:replay.durationMs,
      replayRuntimeMs:runtime, replayStaffMs:staff };
  };
}
