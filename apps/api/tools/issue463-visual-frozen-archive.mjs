// Read immutable frozen PNG bytes directly from the two owner-approved ZIPs.
// The exact archive hash is checked BEFORE decompressing any entry.
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";

export const frozenCommit = "2166a6760803e1a5084c6230b15706549426d8c8";
const frozen = {
  guest: {
    name: "guest-prototype.zip",
    sha256: "cc661d944479060647064811ea0c5a194ae177a155f7fbb4a10171ddf0c88da5",
  },
  dashboard: {
    name: "dashboard-prototype.zip",
    sha256: "3c30464310194e1c636865277aaedaff758d8629d3126340c4965ac7244e280d",
  },
};
const cache = new Map();
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function fromGit(root, path) {
  return execFileSync("git", [
    "show", frozenCommit + ":docs/prototypes/issue-463/" + path,
  ], { cwd: root, windowsHide: true, maxBuffer: 16_000_000 });
}

function zipEntries(bytes) {
  // Both hash-pinned archives are ordinary small ZIP32 files. Fail on any
  // unexpected structure, encryption, duplicate path, Zip64 or expansion.
  const marker = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const end = bytes.lastIndexOf(marker);
  if (end < 0 || end + 22 > bytes.length ||
      bytes.readUInt16LE(end + 4) !== 0 || bytes.readUInt16LE(end + 6) !== 0 ||
      bytes.readUInt16LE(end + 8) !== bytes.readUInt16LE(end + 10) ||
      bytes.readUInt32LE(end + 12) === 0xffffffff ||
      end + 22 + bytes.readUInt16LE(end + 20) !== bytes.length) {
    throw Error("Issue463 frozen ZIP central directory is unsupported.");
  }
  const count = bytes.readUInt16LE(end + 10);
  let offset = bytes.readUInt32LE(end + 16);
  const centralStart = offset;
  const limit = offset + bytes.readUInt32LE(end + 12);
  if (limit > end || count > 100) throw Error("Issue463 frozen ZIP directory is invalid.");
  const entries = new Map();
  for (let i = 0; i < count; i++) {
    if (offset + 46 > limit || bytes.readUInt32LE(offset) !== 0x02014b50) {
      throw Error("Issue463 frozen ZIP entry header is invalid.");
    }
    const flags = bytes.readUInt16LE(offset + 8);
    const method = bytes.readUInt16LE(offset + 10);
    const packed = bytes.readUInt32LE(offset + 20);
    const expanded = bytes.readUInt32LE(offset + 24);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const local = bytes.readUInt32LE(offset + 42);
    const next = offset + 46 + nameLength + extraLength + commentLength;
    if (next > limit || flags & 1 || ![0, 8].includes(method) ||
        packed > 16_000_000 || expanded > 16_000_000 ||
        local + 30 > bytes.length || bytes.readUInt32LE(local) !== 0x04034b50) {
      throw Error("Issue463 frozen ZIP contains an unsupported entry.");
    }
    // The approved Windows ZIP uses backslashes in its entry names.
    // Normalize identifiers in memory only; never modify the frozen bytes.
    const name = bytes.subarray(offset + 46, offset + 46 + nameLength)
      .toString("utf8").replaceAll("\\", "/");
    if (entries.has(name)) throw Error("Issue463 frozen ZIP duplicate asset.");
    const begin = local + 30 + bytes.readUInt16LE(local + 26) +
      bytes.readUInt16LE(local + 28);
    if (begin + packed > centralStart) {
      throw Error("Issue463 frozen ZIP entry exceeds local region.");
    }
    const compressed = bytes.subarray(begin, begin + packed);
    const decoded = method === 8 ? inflateRawSync(compressed) : compressed;
    if (decoded.length !== expanded) throw Error("Issue463 frozen ZIP size mismatch.");
    if (name.startsWith("screenshots/") && name.endsWith(".png")) {
      if (!/^screenshots\/[a-z0-9-]+\.png$/u.test(name)) {
        throw Error("Issue463 unexpected screenshot path in frozen ZIP.");
      }
      entries.set(name, Buffer.from(decoded));
    }
    offset = next;
  }
  if (offset !== limit) throw Error("Issue463 frozen ZIP directory tail mismatch.");
  return entries;
}

export function frozenArchive(root, kind) {
  if (!(kind in frozen)) throw Error("Issue463 unknown frozen archive.");
  if (cache.has(kind)) return cache.get(kind);
  const spec = frozen[kind];
  const bytes = fromGit(root, spec.name);
  if (sha256(bytes) !== spec.sha256) {
    throw Error("Issue463 frozen archive SHA-256 mismatch: " + spec.name);
  }
  const asset = {
    name: spec.name, sha256: spec.sha256,
    screenshots: zipEntries(bytes),
  };
  cache.set(kind, asset);
  return asset;
}

export function frozenPng(root, kind, name) {
  const path = "screenshots/" + name;
  const bytes = frozenArchive(root, kind).screenshots.get(path);
  if (!bytes) throw Error("Issue463 missing frozen screenshot " + kind + "/" + name);
  return bytes;
}

export function assertPinnedStandaloneCopies(root) {
  const correspondences = [
    ["guest", "guest-ar-light.png", "proposed-ar-light.png"],
    ["guest", "guest-ar-dark.png", "proposed-ar-dark.png"],
    ["guest", "guest-en-light.png", "proposed-en-light.png"],
    ["guest", "guest-en-dark.png", "proposed-en-dark.png"],
    ["dashboard", "dashboard-en-light.png", "full-en-light.png"],
    ["dashboard", "dashboard-ar-dark.png", "full-ar-dark.png"],
    ["dashboard", "dashboard-expanded.png", "expanded-dark.png"],
    ["dashboard", "dashboard-proposed.png", "proposed-dark.png"],
    ["dashboard", "dashboard-original.png", "original-dark.png"],
  ];
  for (const [kind, standalone, entry] of correspondences) {
    if (sha256(fromGit(root, "screenshots/" + standalone)) !==
        sha256(frozenPng(root, kind, entry))) {
      throw Error("Issue463 ZIP and pinned frozen standalone asset differ: " + standalone);
    }
  }
}
