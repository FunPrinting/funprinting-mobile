#!/usr/bin/env node
/**
 * Builds one OTA update (Expo Updates protocol v1) from `npx expo export --platform android --output-dir dist`.
 * Adapted from CampusFleet; contract in FunPrinting-Web docs/OTA.md.
 *
 *   APP_VARIANT=<app> node scripts/ota-build-update.mjs <app> <runtimeVersion> <releaseTag> <distDir> <outDir>
 *
 * Writes to <outDir>:
 *   files/<file>   the JS bundle (bundle-<md5>.hbc) and every asset (<md5>.<ext>), uploaded to GitHub prerelease <releaseTag>
 *   update.json    { id, app, platform, runtimeVersion, createdAt, releaseTag, manifest (exact string), signature }
 * Asset URLs: https://github.com/FunPrinting/funprinting-mobile/releases/download/<releaseTag>/<file>.
 * With OTA_SIGNING_KEY (PEM) the manifest string is signed (RSA SHA-256), matching
 * updates.codeSigningMetadata { keyid: "main", alg: "rsa-v1_5-sha256" } in app.config.ts; otherwise signature is null.
 * `extra.expoClient` carries the public app config so Constants.expoConfig works inside the update.
 */
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildManifest, isApp, manifestAsset, signManifest, updateRecord } from "./lib/ota.mjs";

const [app, runtimeVersion, tag, dist, out] = process.argv.slice(2);
if (!app || !runtimeVersion || !tag || !dist || !out) {
  console.error("usage: ota-build-update.mjs <app> <runtimeVersion> <releaseTag> <distDir> <outDir>");
  process.exit(1);
}
if (!isApp(app)) {
  console.error(`Unknown app "${app}" (customer or partner).`);
  process.exit(1);
}
if ((process.env.APP_VARIANT || "customer") !== app) {
  console.error(`APP_VARIANT=${process.env.APP_VARIANT || "(unset = customer)"} does not match app ${app}.`);
  process.exit(1);
}

const meta = JSON.parse(readFileSync(join(dist, "metadata.json"), "utf8")).fileMetadata.android;
mkdirSync(join(out, "files"), { recursive: true });

function asset(path, ext, isLaunch = false) {
  const { file, entry } = manifestAsset(readFileSync(join(dist, path)), ext, tag, isLaunch);
  copyFileSync(join(dist, path), join(out, "files", file));
  return entry;
}

const expoClient = JSON.parse(
  execFileSync("npx", ["expo", "config", "--type", "public", "--json"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })
);
const manifest = buildManifest({
  id: randomUUID(),
  createdAt: new Date().toISOString(),
  runtimeVersion,
  app,
  launchAsset: asset(meta.bundle, "", true),
  assets: meta.assets.map((a) => asset(a.path, a.ext)),
  expoClient,
});
const signature = signManifest(JSON.stringify(manifest), process.env.OTA_SIGNING_KEY);
const record = updateRecord({ app, runtimeVersion, tag, manifest, signature });
writeFileSync(join(out, "update.json"), JSON.stringify(record));
console.log(`update ${manifest.id} for ${app} (runtime ${runtimeVersion}): ${manifest.assets.length + 1} files${signature ? ", signed" : ", unsigned"}`);
