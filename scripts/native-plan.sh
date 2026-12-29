#!/usr/bin/env bash
# Which app needs a new APK and which gets an over-the-air update? (Adapted from CampusFleet.)
# For each app: native fingerprint (the OTA runtime version) vs runtime-<app>.txt on the newest full release that has
# that app's APK (FunPrinting.apk / FunPrintingPartner.apk), the same release the server offers.
#   same      -> JavaScript-only change, ships as an OTA update
#   different, or no APK yet -> new APK
# Env: GH_TOKEN, GITHUB_REPOSITORY, MODE (auto|apk|ota, default auto).
# Writes to $GITHUB_OUTPUT: fp_customer, fp_partner, apk (JSON list of apps), ota (JSON list), any_apk, any_ota.
set -euo pipefail
out="${GITHUB_OUTPUT:-/dev/stdout}"
repo="${GITHUB_REPOSITORY:-FunPrinting/funprinting-mobile}"
mode="${MODE:-auto}"
work="$(mktemp -d)"

gh api "repos/$repo/releases?per_page=50" > "$work/releases.json" 2>/dev/null || {
  echo "Could not list releases (new repo?); treating every app as having no APK."
  echo '[]' > "$work/releases.json"
}

inputs="[]"
for app in customer partner; do
  fp=$(APP_VARIANT=$app npx expo-updates fingerprint:generate --platform android \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).hash))')
  echo "fp_$app=$fp" >> "$out"
  tag=$(node --input-type=module -e "
    import { readFileSync } from 'node:fs';
    import { latestApkRelease } from './scripts/lib/ota.mjs';
    const r = latestApkRelease(JSON.parse(readFileSync('$work/releases.json', 'utf8')), '$app');
    console.log(r ? r.tag_name : '');")
  old=""
  if [ -n "$tag" ]; then
    gh release download "$tag" --repo "$repo" --pattern "runtime-$app.txt" --dir "$work/$app" 2>/dev/null || true
    old=$(head -n1 "$work/$app/runtime-$app.txt" 2>/dev/null | tr -d '[:space:]' || true)
  fi
  echo "$app: fingerprint $fp; latest APK ${tag:-none} with runtime ${old:-unknown}"
  inputs=$(node -e "const a=JSON.parse(process.argv[1]);a.push({app:'$app',fingerprint:'$fp',released:process.argv[2]||null});console.log(JSON.stringify(a))" "$inputs" "$old")
done

node --input-type=module -e "
  import { appendFileSync } from 'node:fs';
  import { planReleases } from './scripts/lib/ota.mjs';
  const p = planReleases('$mode', JSON.parse(process.argv[1]));
  const lines = ['apk=' + JSON.stringify(p.apk), 'ota=' + JSON.stringify(p.ota), 'any_apk=' + (p.apk.length > 0), 'any_ota=' + (p.ota.length > 0)];
  appendFileSync('$out', lines.join('\n') + '\n');
  console.log('Mode $mode. APK: ' + (p.apk.join(', ') || 'none') + '. OTA: ' + (p.ota.join(', ') || 'none') + '.');
  for (const a of p.orphan) console.log('::warning::' + a + ': native code changed but mode is ota; no installed APK runs this update until a new APK ships.');
" "$inputs"
