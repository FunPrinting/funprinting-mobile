/**
 * Runtime version = fingerprint of everything native (libraries, config plugins, app config, modules/).
 * An OTA update only reaches APKs with the same fingerprint, so JavaScript never runs on a native build it does
 * not match. Skipped (same as CampusFleet): version numbers (CI sets them per APK, they do not change native code),
 * package.json scripts and .gitignore. Also ignored: docs, tests and markdown, which never reach the APK.
 */
/** @type {import('expo/fingerprint').Config} */
module.exports = {
  sourceSkips: ["ExpoConfigVersions", "ExpoConfigRuntimeVersionIfString", "PackageJsonScriptsAll", "GitIgnore"],
  ignorePaths: ["docs/**", "test/**", "**/*.md", "modules/*/android/src/test/**"],
};
