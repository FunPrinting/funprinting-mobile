/**
 * Pure parts of the release scripts (no file system, no network), shared by scripts/*.mjs and test/release.
 * Contract: FunPrinting-Web docs/OTA.md ("Release contract for the mobile CI").
 */
import { createHash, createSign } from "node:crypto";

export const REPO = "FunPrinting/funprinting-mobile";

/** The two apps from app.config.ts (APP_VARIANT) and the files their releases carry. */
export const APPS = {
  customer: { apk: "FunPrinting.apk", runtimeFile: "runtime-customer.txt" },
  partner: { apk: "FunPrintingPartner.apk", runtimeFile: "runtime-partner.txt" },
};
export const isApp = (app) => Object.prototype.hasOwnProperty.call(APPS, app);

/** Updates kept per app in index.json (OTA.md). */
export const KEEP_PER_APP = 15;

/** Tags and versions for one CI run. */
export const releaseTag = (run) => `v2.0.${run}`;
export const otaTag = (app, run) => `ota-${app}-${run}`;
export const appVersion = (run) => `2.0.${run}`;
export const versionCode = (run) => 200000 + Number(run);

export const assetUrl = (tag, file) =>
  `https://github.com/${REPO}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(file)}`;

const MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  otf: "font/otf",
  wav: "audio/wav",
  mp3: "audio/mpeg",
  json: "application/json",
};
export const sha256 = (buf) => createHash("sha256").update(buf).digest("base64url");
export const md5 = (buf) => createHash("md5").update(buf).digest("hex");

/**
 * One manifest asset (Expo Updates v1) from a file's bytes. Returns the file name to upload to the release and the
 * manifest entry. The launch asset (JS bundle) is uploaded as bundle-<md5>.hbc; other assets as <md5>.<ext>.
 */
export function manifestAsset(buf, ext, tag, isLaunch = false) {
  const key = md5(buf);
  const file = isLaunch ? `bundle-${key}.hbc` : `${key}${ext ? "." + ext : ""}`;
  return {
    file,
    entry: {
      hash: sha256(buf),
      key,
      contentType: isLaunch ? "application/javascript" : MIME[ext] || "application/octet-stream",
      ...(isLaunch ? {} : { fileExtension: `.${ext}` }),
      url: assetUrl(tag, file),
    },
  };
}

/** The manifest object in the field order the server serves (OTA.md: id, createdAt, runtimeVersion, ...). */
export function buildManifest({ id, createdAt, runtimeVersion, app, launchAsset, assets, expoClient }) {
  return { id, createdAt, runtimeVersion, launchAsset, assets, metadata: { app }, extra: { expoClient } };
}

/** rsa-v1_5-sha256 signature (base64) of the exact manifest string, or null without a key. */
export function signManifest(manifestString, privateKeyPem) {
  if (!privateKeyPem) return null;
  const s = createSign("RSA-SHA256");
  s.update(manifestString, "utf8");
  return s.sign(privateKeyPem, "base64");
}

/** update.json: one index entry before it is added (OTA.md index.json "updates" item). */
export function updateRecord({ app, runtimeVersion, tag, manifest, signature }) {
  return {
    id: manifest.id,
    app,
    platform: "android",
    runtimeVersion,
    createdAt: manifest.createdAt,
    releaseTag: tag,
    manifest: JSON.stringify(manifest),
    signature: signature ?? null,
  };
}

export const emptyIndex = () => ({ version: 1, updates: [] });

function finish(index, now) {
  const updates = [...(index.updates || [])].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
  const perApp = {};
  return {
    ...index,
    version: 1,
    updatedAt: now,
    updates: updates.filter((u) => (perApp[u.app] = (perApp[u.app] || 0) + 1) <= KEEP_PER_APP),
  };
}

/** Adds updates (enabled), newest first, keeping KEEP_PER_APP per app. An id already listed is replaced. */
export function addUpdates(index, records, now = new Date().toISOString()) {
  const ids = new Set(records.map((r) => r.id));
  const kept = (index?.updates || []).filter((u) => !ids.has(u.id));
  return finish({ ...(index || emptyIndex()), updates: [...records.map((r) => ({ ...r, disabled: false })), ...kept] }, now);
}

/**
 * Disables one update of an app: `which` = an update id (prefix of at least 8 characters accepted) or "latest"
 * (the app's newest enabled update). Returns { index, update } or throws with a message for the workflow log.
 */
export function rollbackUpdate(index, app, which = "latest", now = new Date().toISOString()) {
  const sorted = finish(index || emptyIndex(), now);
  const target = String(which || "latest").trim().toLowerCase();
  let update;
  if (target === "latest") {
    update = sorted.updates.find((u) => u.app === app && !u.disabled);
    if (!update) throw new Error(`No enabled update for ${app}.`);
  } else {
    if (target.length < 8) throw new Error("Give the full update id (or at least its first 8 characters), or \"latest\".");
    const matches = sorted.updates.filter((u) => u.app === app && u.id.toLowerCase().startsWith(target));
    if (matches.length !== 1) throw new Error(matches.length ? `Update id ${which} is ambiguous.` : `No ${app} update with id ${which}.`);
    update = matches[0];
    if (update.disabled) throw new Error(`Update ${update.id} is already disabled.`);
  }
  const updates = sorted.updates.map((u) => (u === update ? { ...u, disabled: true, disabledAt: now } : u));
  return { index: { ...sorted, updates }, update: { ...update, disabled: true, disabledAt: now } };
}

/**
 * The newest full release (not draft, not prerelease) that has this app's APK, from the GitHub releases API list.
 * Same choice the server makes (latest.ts findLatestApk).
 */
export function latestApkRelease(releases, app) {
  const apk = APPS[app].apk;
  return (
    (releases || [])
      .filter((r) => !r.draft && !r.prerelease && (r.assets || []).some((a) => a.name === apk))
      .sort((a, b) => (a.published_at < b.published_at ? 1 : a.published_at > b.published_at ? -1 : 0))[0] || null
  );
}

/**
 * Which app needs an APK and which gets an OTA update.
 *   mode auto: APK when the fingerprint differs from the runtime of that app's latest APK (or there is none)
 *   mode apk:  APK for every app
 *   mode ota:  OTA for every app (an update for a fingerprint no APK has reaches no phone; flagged in `orphan`)
 * apps: [{ app, fingerprint, released }]   released = runtime-<app>.txt of the latest APK, or null
 */
export function planReleases(mode, apps) {
  const apk = [];
  const ota = [];
  const orphan = [];
  for (const { app, fingerprint, released } of apps) {
    const changed = !released || released.trim() !== fingerprint;
    if (mode === "apk" || (mode !== "ota" && changed)) apk.push(app);
    else {
      ota.push(app);
      if (changed) orphan.push(app);
    }
  }
  return { apk, ota, orphan };
}
