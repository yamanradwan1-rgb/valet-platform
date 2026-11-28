/**
 * Offline compare of real P7 captures against immutable frozen Git images.
 * No mock UI, database, Docker, resizing, threshold, mask or pixel waiver.
 *
 * node apps/api/tools/issue463-visual-raw-compare.mjs <owner-32hex> <candidate-40hex>
 * Run only after the owned P7 evidence manifest exists.
 */
import { execFileSync } from "node:child_process";
import { Buffer } from "node:buffer";
import console from "node:console";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const frozenCommit = "2166a6760803e1a5084c6230b15706549426d8c8";
const [owner, candidate] = process.argv.slice(2);
if (!/^[a-f0-9]{32}$/.test(owner ?? "") || !/^[a-f0-9]{40}$/.test(candidate ?? "") ||
    process.argv.length !== 4) {
  throw Error("Issue463 visual compare requires exact owner and candidate SHA.");
}
const evidenceDir = resolve(root, "tmp/issue463-p7-proof", owner);
const manifest = JSON.parse(await readFile(resolve(evidenceDir, "manifest.json"), "utf8"));
if (manifest.owner !== owner || manifest.candidate !== candidate ||
    manifest.synthetic !== true || manifest.pixelAcceptance !== false) {
  throw Error("Issue463 visual compare refuses mismatched/unattested evidence.");
}
const entries = new Map(manifest.captures.map((entry) => [entry.name, entry]));
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function candidateImage(name) {
  const entry = entries.get(name);
  if (!entry || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
    throw Error("Issue463 capture absent from the actual manifest: " + name);
  }
  const bytes = await readFile(resolve(evidenceDir, name + ".png"));
  if (hash(bytes) !== entry.sha256) {
    throw Error("Issue463 capture hash mismatch: " + name);
  }
  return bytes;
}
function frozenImage(name) {
  return execFileSync("git", [
    "show", frozenCommit + ":docs/prototypes/issue-463/screenshots/" + name,
  ], { cwd: root, windowsHide: true, maxBuffer: 8_000_000 });
}
async function rgb(bytes, extract) {
  const result = sharp(bytes);
  if (extract) result.extract(extract);
  return result.removeAlpha().raw().toBuffer({ resolveWithObject: true });
}

async function guestDiff(locale, theme, diffDir) {
  const name = "visual-guest-" + locale + "-" + theme + "-empty";
  const reference = frozenImage("guest-" + locale + "-" + theme + ".png");
  const actual = await candidateImage(name);
  const refMeta = await sharp(reference).metadata();
  const liveMeta = await sharp(actual).metadata();
  // Historical Guest toolbar is exactly 47px; compare all original app pixels
  // left after that, and all corresponding pixels from the live app top.
  if (refMeta.width !== 390 || refMeta.height !== 846 ||
      liveMeta.width !== 390 || liveMeta.height < 799) {
    return {
      name, referenceSize: [refMeta.width, refMeta.height],
      candidateSize: [liveMeta.width, liveMeta.height],
      status: "UNALIGNED_DIMENSIONS",
    };
  }
  const frozen = await rgb(reference, { left: 0, top: 47, width: 390, height: 799 });
  const current = await rgb(actual, { left: 0, top: 0, width: 390, height: 799 });
  if (frozen.info.channels !== 3 || current.info.channels !== 3) {
    throw Error("Issue463 unexpected RGB capture channels.");
  }
  const difference = Buffer.alloc(frozen.data.length);
  let changed = 0;
  let maxRgbDelta = 0;
  let sum = 0;
  for (let i = 0; i < difference.length; i += 3) {
    let pixelChanged = false;
    for (let channel = 0; channel < 3; channel++) {
      const delta = Math.abs(frozen.data[i + channel] - current.data[i + channel]);
      difference[i + channel] = delta;
      sum += delta;
      maxRgbDelta = Math.max(maxRgbDelta, delta);
      if (delta !== 0) pixelChanged = true;
    }
    if (pixelChanged) changed++;
  }
  const diffName = name + ".raw-diff.png";
  const bytes = await sharp(difference, {
    raw: { width: 390, height: 799, channels: 3 },
  }).png().toBuffer();
  await writeFile(resolve(diffDir, diffName), bytes, { flag: "wx" });
  return {
    name, referenceSize: [390, 846], candidateSize: [liveMeta.width, liveMeta.height],
    coordinateTransform: { referenceTop: 47, candidateTop: 0 },
    comparedPixels: 390 * 799, changedPixels: changed,
    meanAbsoluteRgbDifference: Math.round(sum / difference.length * 10000) / 10000,
    maxRgbDelta, rawDiff: "raw-diffs/" + diffName,
    status: changed === 0 ? "IDENTICAL_COMPARABLE_REGION" : "RAW_PIXEL_DIFFERENCE",
  };
}

async function dashboardGeometry(locale, theme) {
  const name = "visual-dashboard-" + locale + "-" + theme + "-section-expanded";
  const actual = await candidateImage(name);
  const reference = frozenImage("dashboard-" + locale + "-" + theme + ".png");
  const archive = await sharp(reference).metadata();
  const live = await sharp(actual).metadata();
  return {
    name, referenceSize: [archive.width, archive.height],
    candidateSize: [live.width, live.height],
    status: "REFERENCE_CONTENT_AND_SHELL_DIFFER",
    // Archived mock and protected real UI use different original layout
    // shells and the backend legitimately produces SHA256(UUID) pseudorefs.
    rawPixelDiff: null, pixelAcceptance: false,
  };
}

const diffDir = resolve(evidenceDir, "raw-diffs");
await mkdir(diffDir, { recursive: true });
const guest = [];
for (const locale of ["ar", "en"]) {
  for (const theme of ["light", "dark"]) {
    guest.push(await guestDiff(locale, theme, diffDir));
  }
}
const dashboard = [
  await dashboardGeometry("en", "light"),
  await dashboardGeometry("ar", "dark"),
];
const report = {
  candidate, owner, frozenCommit, pixelAcceptance: false,
  method: "Unmasked RGB absolute pixel differences; only 47px frozen Guest toolbar removed",
  guest, dashboard,
  blockers: [
    "Frozen Guest references have no effective session Branding; real Guest uses company #176BFF, including dark theme.",
    "Frozen Dashboard VISIT-* values are mock static strings; protected SQL derives SHA256(UUID) pseudoreferences.",
    "Frozen Dashboard is an 803px mock shell; real Analytics contains authenticated layout and section-width constraints.",
    "Different geometry/data prohibit meaningful whole-Dashboard raw pixel parity; no masking or waiver was applied.",
  ],
};
await writeFile(resolve(evidenceDir, "visual-raw-compare.json"),
  JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({
  candidate, owner, pixelAcceptance: false,
  guest: guest.map(({ name, changedPixels, comparedPixels, status }) =>
    ({ name, changedPixels, comparedPixels, status })),
  dashboard: dashboard.map(({ name, status }) => ({ name, status })),
  report: "visual-raw-compare.json",
}));
