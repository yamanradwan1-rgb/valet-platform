import { Buffer } from "node:buffer";
import console from "node:console";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The exact candidate was checked clean before execution. Next's build may
// append this generated reference; do not accept or overwrite any other edit.
export function snapshotGeneratedDashboardTypes(root) {
  const path = join(root, "apps/dashboard/next-env.d.ts");
  const original = readFileSync(path);
  const text = original.toString("utf8");
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const anchor = 'import "./.next/types/routes.d.ts";' + newline;
  const reference = 'import "./.next/types/root-params.d.ts";' + newline;
  const generated = Buffer.from(text.replace(anchor, anchor + reference));
  const recognized = text.includes(anchor) && !text.includes(reference) &&
    Buffer.from(text).equals(original);
  return () => {
    const current = readFileSync(path);
    if (current.equals(original)) return;
    if (!recognized || !current.equals(generated)) {
      throw new Error("Issue463 unexpected generated dashboard type change; preserved for review.");
    }
    writeFileSync(path, original);
    if (!readFileSync(path).equals(original)) {
      throw new Error("Issue463 dashboard generated type restoration failed.");
    }
    console.log("PASS restored exact Next-generated dashboard type reference");
  };
}
