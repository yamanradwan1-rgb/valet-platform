/**
 * Offline, exact-binary frozen screenshot comparison against real P7 captures.
 *
 * node apps/api/tools/issue463-visual-raw-compare.mjs <owner-32hex> <candidate-40hex>
 *
 * No database, mock render, resizing, pixel masking, similarity threshold or
 * visual-acceptance claim. The Dashboard diagnostic overlaps are deliberately
 * UNALIGNED: its frozen standalone mock has a different shell/identifiers.
 */
import { Buffer } from "node:buffer";
import console from "node:console";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

import {
  assertPinnedStandaloneCopies, frozenArchive, frozenCommit, frozenPng, sha256,
} from "./issue463-visual-frozen-archive.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const [owner, candidate] = process.argv.slice(2);
if (!/^[a-f0-9]{32}$/u.test(owner ?? "") ||
    !/^[a-f0-9]{40}$/u.test(candidate ?? "") ||
    process.argv.length !== 4) {
  throw Error("Issue463 visual compare needs the exact P7 owner and candidate SHA.");
}

const directory = resolve(root, "tmp/issue463-p7-proof", owner);
const manifest = JSON.parse(await readFile(resolve(directory, "manifest.json"), "utf8"));
if (manifest.owner !== owner || manifest.candidate !== candidate ||
    manifest.synthetic !== true || manifest.pixelAcceptance !== false ||
    !Array.isArray(manifest.captures)) {
  throw Error("Issue463 visual compare refuses wrong/unattested evidence manifest.");
}
const records = new Map();
for (const capture of manifest.captures) {
  if (!/^[a-z0-9-]{1,80}$/u.test(capture?.name ?? "") ||
      !/^[a-f0-9]{64}$/u.test(capture?.sha256 ?? "") ||
      records.has(capture.name)) {
    throw Error("Issue463 invalid or duplicate capture evidence.");
  }
  records.set(capture.name, capture);
}
async function realPng(name) {
  const receipt = records.get(name);
  if (!receipt) throw Error("Issue463 missing real mounted capture " + name);
  const bytes = await readFile(resolve(directory, name + ".png"));
  if (sha256(bytes) !== receipt.sha256) {
    throw Error("Issue463 capture checksum mismatch: " + name);
  }
  return bytes;
}

// Verify BOTH full original archives, not just the isolated checked-in PNGs.
const archives = {};
for (const kind of ["guest", "dashboard"]) {
  const archive = frozenArchive(root, kind);
  archives[kind] = {
    name: archive.name, sha256: archive.sha256,
    screenshotCount: archive.screenshots.size,
  };
}
assertPinnedStandaloneCopies(root);

const pairs = [
  ...["ar-light", "ar-dark", "en-light", "en-dark"].map((state) => ({
    kind: "guest", reference: "proposed-" + state + ".png",
    candidate: "visual-guest-" + state + "-empty", referenceTop: 47,
    method: "GUEST_ARCHIVE_TOOLBAR_47PX",
  })),
  ...[
    ["selected-empty.png", "visual-guest-en-light-selected-empty"],
    ["selected-multiline.png", "visual-guest-en-light-selected-multiline"],
    ["success.png", "visual-guest-en-light-saved"],
    ["width-320.png", "visual-guest-ar-dark-width-320"],
    ["width-390.png", "visual-guest-ar-dark-width-390"],
    ["width-1280.png", "visual-guest-ar-dark-width-1280"],
    ["keyboard-reduced-viewport.png", "visual-guest-ar-dark-reduced-viewport"],
  ].map(([reference, candidate]) => ({
    kind: "guest", reference, candidate, referenceTop: 47,
    method: "GUEST_ARCHIVE_TOOLBAR_47PX",
  })),
  ...["en-light", "en-dark", "ar-light", "ar-dark"].map((state) => ({
    kind: "dashboard", reference: "full-" + state + ".png",
    candidate: "visual-dashboard-" + state + "-section-expanded", referenceTop: 0,
    method: "UNALIGNED_DASHBOARD_TOP_LEFT_OVERLAP_ONLY",
  })),
  ...[
    ["proposed-dark.png", "visual-dashboard-en-dark-section-collapsed"],
    ["expanded-dark.png", "visual-dashboard-en-dark-section-expanded"],
    ["mobile-ar.png", "visual-dashboard-ar-dark-width-320-section-second-expanded"],
  ].map(([reference, candidate]) => ({
    kind: "dashboard", reference, candidate, referenceTop: 0,
    method: "UNALIGNED_DASHBOARD_TOP_LEFT_OVERLAP_ONLY",
  })),
];
const comparedReferences = new Set();
const comparedCandidates = new Set();
const diffDirectory = resolve(directory, "raw-diffs");
await mkdir(diffDirectory, { recursive: true });

async function normalizedRgb(bytes, extract) {
  const image = sharp(bytes);
  if (extract) image.extract(extract);
  const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== 3) throw Error("Issue463 unsupported raw RGB format.");
  return { data, info };
}
function rect(x, y, width, height) {
  return width > 0 && height > 0 ? { x, y, width, height, pixels: width * height } : null;
}

async function compare(pair, index) {
  const reference = frozenPng(root, pair.kind, pair.reference);
  const candidatePng = await realPng(pair.candidate);
  const referenceMeta = await sharp(reference).metadata();
  const candidateMeta = await sharp(candidatePng).metadata();
  if (!referenceMeta.width || !referenceMeta.height ||
      !candidateMeta.width || !candidateMeta.height ||
      referenceMeta.height <= pair.referenceTop) {
    throw Error("Issue463 invalid frozen/candidate PNG dimensions.");
  }
  const referenceWidth = referenceMeta.width;
  const referenceHeight = referenceMeta.height;
  const candidateWidth = candidateMeta.width;
  const candidateHeight = candidateMeta.height;
  const width = Math.min(referenceWidth, candidateWidth);
  const height = Math.min(referenceHeight - pair.referenceTop, candidateHeight);
  if (width < 1 || height < 1) throw Error("Issue463 no real RGB overlap.");
  const source = await normalizedRgb(reference, {
    left: 0, top: pair.referenceTop, width, height,
  });
  const actual = await normalizedRgb(candidatePng, {
    left: 0, top: 0, width, height,
  });
  const difference = Buffer.alloc(width * height * 3);
  let changed = 0;
  let maxRgbDelta = 0;
  let channelAbsoluteSum = 0;
  for (let pixel = 0; pixel < width * height; pixel++) {
    let altered = false;
    for (let channel = 0; channel < 3; channel++) {
      const pos = pixel * 3 + channel;
      const delta = Math.abs(source.data[pos] - actual.data[pos]);
      difference[pos] = delta;
      channelAbsoluteSum += delta;
      maxRgbDelta = Math.max(maxRgbDelta, delta);
      if (delta > 0) altered = true;
    }
    if (altered) changed++;
  }
  const png = await sharp(difference, {
    raw: { width, height, channels: 3 },
  }).png().toBuffer();
  const filename = "raw-" + String(index).padStart(2, "0") + "-" +
    pair.kind + "-" + pair.reference.replace(".png", "") + ".png";
  await writeFile(resolve(diffDirectory, filename), png, { flag: "wx" });
  const ignoredArchiveToolbar = rect(0, 0, referenceWidth, pair.referenceTop);
  const referenceRight = rect(width, pair.referenceTop, referenceWidth - width, height);
  const referenceBottom = rect(0, pair.referenceTop + height,
    referenceWidth, referenceHeight - pair.referenceTop - height);
  const candidateRight = rect(width, 0, candidateWidth - width, height);
  const candidateBottom = rect(0, height, candidateWidth, candidateHeight - height);
  const referenceUnmatched = [ignoredArchiveToolbar, referenceRight, referenceBottom].filter(Boolean);
  const candidateUnmatched = [candidateRight, candidateBottom].filter(Boolean);
  const commonPixels = width * height;
  if (referenceUnmatched.reduce((sum, area) => sum + area.pixels, 0) + commonPixels !==
      referenceWidth * referenceHeight ||
      candidateUnmatched.reduce((sum, area) => sum + area.pixels, 0) + commonPixels !==
      candidateWidth * candidateHeight) {
    throw Error("Issue463 unmatched pixel accounting is not exhaustive.");
  }
  comparedReferences.add(pair.kind + "/" + pair.reference);
  comparedCandidates.add(pair.candidate);
  return {
    reference: pair.kind + "/screenshots/" + pair.reference,
    referenceSha256: sha256(reference),
    candidate: pair.candidate,
    candidateSha256: sha256(candidatePng),
    method: pair.method,
    referenceSize: { width: referenceWidth, height: referenceHeight },
    candidateSize: { width: candidateWidth, height: candidateHeight },
    comparedRect: {
      frozen: { x: 0, y: pair.referenceTop, width, height },
      candidate: { x: 0, y: 0, width, height },
    },
    comparedPixels: commonPixels,
    changedPixels: changed,
    changedPercentOfCompared: Number((100 * changed / commonPixels).toFixed(6)),
    meanAbsoluteRgbDifference: Number((channelAbsoluteSum / difference.length).toFixed(6)),
    maxRgbDelta,
    unmatched: { reference: referenceUnmatched, candidate: candidateUnmatched },
    rawDiffPng: "raw-diffs/" + filename,
    status: pair.kind === "dashboard" ? "UNALIGNED_RAW_DIAGNOSTIC_NOT_PARITY" :
      "RAW_DIAGNOSTIC_NOT_PARITY",
  };
}

const comparisons = [];
for (const [index, pair] of pairs.entries()) {
  comparisons.push(await compare(pair, index));
}
const repeatPairs = [
  ...["ar-light", "ar-dark", "en-light", "en-dark"].map((state) =>
    "visual-guest-" + state + "-empty"),
  ...["ar-light", "ar-dark", "en-light", "en-dark"].flatMap((state) => [
    "visual-dashboard-" + state + "-section-collapsed",
    "visual-dashboard-" + state + "-section-expanded",
  ]),
];
const repeatEvidence = [];
for (const [index, base] of repeatPairs.entries()) {
  const firstPng = await realPng(base);
  const secondPng = await realPng(base + "-repeat");
  const first = await normalizedRgb(firstPng);
  const second = await normalizedRgb(secondPng);
  if (first.info.width !== second.info.width ||
      first.info.height !== second.info.height ||
      first.data.length !== second.data.length) {
    repeatEvidence.push({
      first: base, second: base + "-repeat", status: "REPEAT_DIMENSIONS_CHANGED",
      firstDimensions: [first.info.width, first.info.height],
      secondDimensions: [second.info.width, second.info.height],
    });
    continue;
  }
  let changed = 0;
  let maxRgbDelta = 0;
  let sum = 0;
  const deltaBytes = Buffer.alloc(first.data.length);
  for (let i = 0; i < first.data.length; i += 3) {
    let differs = false;
    for (let channel = 0; channel < 3; channel++) {
      const at = i + channel;
      const delta = Math.abs(first.data[at] - second.data[at]);
      deltaBytes[at] = delta;
      sum += delta;
      maxRgbDelta = Math.max(maxRgbDelta, delta);
      differs ||= delta !== 0;
    }
    if (differs) changed++;
  }
  const diffName = "repeat-" + String(index).padStart(2, "0") + ".png";
  const rendered = await sharp(deltaBytes, {
    raw: { width: first.info.width, height: first.info.height, channels: 3 },
  }).png().toBuffer();
  await writeFile(resolve(diffDirectory, diffName), rendered, { flag: "wx" });
  repeatEvidence.push({
    first: base, second: base + "-repeat",
    firstSha256: sha256(firstPng), secondSha256: sha256(secondPng),
    dimensions: [first.info.width, first.info.height],
    comparedPixels: first.info.width * first.info.height,
    changedPixels: changed,
    changedPercentOfCompared: Number(
      (100 * changed / (first.info.width * first.info.height)).toFixed(6)),
    meanAbsoluteRgbDifference: Number((sum / deltaBytes.length).toFixed(6)),
    maxRgbDelta,
    rawDiffPng: "raw-diffs/" + diffName,
    status: "REPEAT_VARIANCE_DIAGNOSTIC_NOT_PARITY",
  });
}
const referenceOnly = [];
for (const kind of ["guest", "dashboard"]) {
  for (const [path, bytes] of frozenArchive(root, kind).screenshots) {
    if (!comparedReferences.has(kind + "/" + path.slice("screenshots/".length))) {
      const metadata = await sharp(bytes).metadata();
      referenceOnly.push({
        reference: kind + "/" + path,
        sha256: sha256(bytes),
        dimensions: { width: metadata.width, height: metadata.height },
        status: "NO_AUTHENTIC_MATCHING_CAPTURE_YET",
      });
    }
  }
}
const candidateOnly = Array.from(records.keys()).filter((name) => !comparedCandidates.has(name));
const report = {
  candidate, owner, frozenCommit, frozenArchives: archives,
  synthetic: true, pixelAcceptance: false,
  description: "Exact RGB comparisons on real common pixels only. No resize, mask, color filter, tolerance or hidden crop.",
  comparisons, repeatEvidence, referenceOnly, candidateOnly,
  outstanding: [
    "Original production baseline has not been captured under the same environment.",
    "Real Guest branding differs from unbranded frozen mock dark tokens.",
    "Dashboard frozen references are standalone mock panels; their top-left raw overlaps are NOT geometrically aligned.",
    "Frozen static VISIT IDs cannot be substituted for secure SHA256(UUID) visit pseudoreferences.",
    "Physical keyboard/touch/200% zoom and all error-state parity remain unproven.",
  ],
};
await writeFile(resolve(directory, "visual-raw-compare.json"),
  JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
console.log(JSON.stringify({
  candidate, owner, pixelAcceptance: false,
  frozenArchives: archives, compared: comparisons.length,
  repeated: repeatEvidence.length,
  referenceOnly: referenceOnly.length, candidateOnly: candidateOnly.length,
  totalChangedPixels: comparisons.reduce((sum, entry) => sum + entry.changedPixels, 0),
  report: "visual-raw-compare.json",
}));
