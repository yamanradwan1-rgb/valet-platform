// Lifetimes for one real old Nest API held through the official 155 -> 157 migration.
import { prepareOldBinary, startOldApi } from "./issue463-w20-old-binary.mjs";
import { verifyOldApiHttp } from "./issue463-w20-old-http.mjs";

export async function startOldBinaryProof(root, env, owner, manifest, state) {
  const binary = await prepareOldBinary(root, owner, manifest, state);
  let api;
  try {
    api = await startOldApi(binary, env, state);
    const initialPid = await api.checkLive();
    return {
      oldSourceCommit: "b02cad5eca2011e6be415b6f078206e3615998c3",
      pid: initialPid,
      stopNow: api.stopNow,
      async verify(stage) {
        if (await api.checkLive() !== initialPid) {
          throw Error("Issue463 W20 old Nest process PID changed across migration.");
        }
        return verifyOldApiHttp(root, api, env.MIGRATION_DATABASE_URL, stage);
      },
      async close() {
        await api.close();
        binary.close();
      },
    };
  } catch (error) {
    if (api) await api.close();
    binary.close();
    throw error;
  }
}
