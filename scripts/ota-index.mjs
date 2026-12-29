#!/usr/bin/env node
/**
 * Maintains the OTA index (GitHub prerelease "ota-index", asset index.json) read by FunPrinting-Web
 * /api/ota/manifest and /api/app/latest. Format: FunPrinting-Web docs/OTA.md.
 *
 *   node scripts/ota-index.mjs add <index.json> <update.json>...             add new updates (newest first)
 *   node scripts/ota-index.mjs rollback <index.json> <app> [<id>|latest]     disable one update (default: newest enabled)
 *
 * Keeps the 15 newest updates per app. A missing index.json starts empty.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { addUpdates, emptyIndex, isApp, rollbackUpdate } from "./lib/ota.mjs";

const [cmd, indexPath, ...rest] = process.argv.slice(2);
const fail = (msg) => {
  console.error(msg);
  process.exit(1);
};
if (!indexPath) fail("usage: ota-index.mjs add|rollback <index.json> ...");
const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, "utf8")) : emptyIndex();

let next;
if (cmd === "add") {
  if (!rest.length) fail("add: no update.json files given");
  next = addUpdates(index, rest.map((f) => JSON.parse(readFileSync(f, "utf8"))));
  for (const f of rest) console.log(`Added ${JSON.parse(readFileSync(f, "utf8")).id} (${f}).`);
} else if (cmd === "rollback") {
  const [app, which = "latest"] = rest;
  if (!isApp(app)) fail(`Unknown app "${app}" (customer or partner).`);
  try {
    const r = rollbackUpdate(index, app, which);
    next = r.index;
    console.log(`Disabled ${r.update.id} (${app}, created ${r.update.createdAt}, ${r.update.releaseTag}).`);
  } catch (err) {
    fail(err.message);
  }
} else {
  fail("usage: ota-index.mjs add|rollback ...");
}
writeFileSync(indexPath, JSON.stringify(next));
console.log(`index: ${next.updates.length} updates`);
