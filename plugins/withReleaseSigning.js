/**
 * Release signing for the APK, decided when Gradle runs (not at prebuild), so the generated android/ project and
 * the native fingerprint are the same with or without a key.
 *
 *   Gradle properties FP_RELEASE_STORE_FILE, FP_RELEASE_STORE_PASSWORD, FP_RELEASE_KEY_ALIAS, FP_RELEASE_KEY_PASSWORD
 *   (CI passes them as ORG_GRADLE_PROJECT_FP_RELEASE_* environment variables from the ANDROID_KEYSTORE_* secrets)
 *     set     -> assembleRelease signs with that keystore
 *     not set -> React Native's default: the template debug keystore (android/app/debug.keystore, the same file in
 *                every prebuild), which is what the old partner-mobile APKs (up to v1.0.52) were signed with, so
 *                those installs can update in place.
 *
 * Usage (app.config.ts): "./plugins/withReleaseSigning"
 */
const { withAppBuildGradle } = require("expo/config-plugins");

const MARK = "// withReleaseSigning";
const HAS_KEY = "findProperty('FP_RELEASE_STORE_FILE')";

const RELEASE_CONFIG = `
        ${MARK}: release key from Gradle properties when present
        if (${HAS_KEY}) {
            release {
                storeFile file(${HAS_KEY})
                storePassword findProperty('FP_RELEASE_STORE_PASSWORD')
                keyAlias findProperty('FP_RELEASE_KEY_ALIAS')
                keyPassword findProperty('FP_RELEASE_KEY_PASSWORD')
            }
        }`;

/** Pure transform of android/app/build.gradle (exported for tests). */
function applyReleaseSigning(src) {
  if (src.includes(MARK)) return src;
  const open = "signingConfigs {";
  if (!src.includes(open)) throw new Error(`withReleaseSigning: "${open}" not found in app/build.gradle`);
  src = src.replace(open, `${open}${RELEASE_CONFIG}`);

  const types = src.indexOf("buildTypes {");
  const release = types < 0 ? -1 : src.indexOf("release {", types);
  const debugLine = "signingConfig signingConfigs.debug";
  const at = release < 0 ? -1 : src.indexOf(debugLine, release);
  if (at < 0) throw new Error("withReleaseSigning: release buildType signingConfig not found in app/build.gradle");
  return (
    src.slice(0, at) +
    `signingConfig ${HAS_KEY} ? signingConfigs.release : signingConfigs.debug ${MARK}` +
    src.slice(at + debugLine.length)
  );
}

function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== "groovy") throw new Error("withReleaseSigning: app/build.gradle is not Groovy");
    cfg.modResults.contents = applyReleaseSigning(cfg.modResults.contents);
    return cfg;
  });
}

module.exports = withReleaseSigning;
module.exports.applyReleaseSigning = applyReleaseSigning;
