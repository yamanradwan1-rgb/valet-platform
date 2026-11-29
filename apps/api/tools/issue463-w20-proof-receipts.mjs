// Exact receipt contracts for each disposable SQL proof step.
export const w20Receipts = new Map([
  ["issue463-p5-selector-xid-proof.mjs", /"result":"PASS","assertions":42,"expectedAssertions":42,/u],
  ["issue463-p2-mixed-credential-races.mjs", /"result":"PASS","scope":"DB05\/DB06","candidate":"[a-f0-9]{40}","database":"[a-z0-9_]+","system":"[0-9]+","assertions":101,"expectedAssertions":101,"scenarios":12,"expectedScenarios":12,/u],
  ["issue463-p2-credential-privacy-races.mjs", /"result":"PASS","scope":"DB07\/PR05","candidate":"[a-f0-9]{40}","database":"[a-z0-9_]+","system":"[0-9]+","assertions":48,"expectedAssertions":48,"scenarios":9,"expectedScenarios":9,/u],
  ["issue463-p2-disposable-smoke.mjs", /"result":"PASS","assertions":230(?:,|\})/u],
  ["issue463-p2-disposable-privacy-races.mjs", /"result":"PASS","assertions":26(?:,|\})/u],
  ["issue463-p5-disposable-projection.mjs", /"result":"PASS","assertions":7(?:,|\})/u],
  ["issue463-p5-disposable-ma-lk.mjs", /"result":"PASS","assertions":52(?:,|\})/u],
  ["issue463-p5-final-races.mjs", /"result":"PASS","assertions":56(?:,|\})/u],
  ["issue463-p5-extra-ma-lk.mjs", /"result":"PASS","assertions":94,"expectedAssertions":94,/u],
  ["rating feedback LEGACY dormant negative proof",
    /"result":"PASS","assertions":9(?:,|\})/u],
  ["issue463-db-integrity-lock-proof.mjs",
    /"result":"PASS","assertions":2[56](?:,|\})/u],
]);
