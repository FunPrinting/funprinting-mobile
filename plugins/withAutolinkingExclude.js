/**
 * Leaves the given Expo modules out of the native build of one app variant.
 *
 * Why a plugin: Expo autolinking reads `expo.autolinking.exclude` only from package.json, which both apps share, and
 * react-native.config.js `platforms: { android: null }` only applies to React Native libraries, not to local Expo
 * modules such as modules/printer-discovery. Both native entry points accept an exclude list, so this plugin writes
 * it there during prebuild:
 *   android/settings.gradle  expoAutolinking.exclude = [...]   (before expoAutolinking.useExpoModules())
 *   ios/Podfile              use_expo_modules!({ exclude: [...] })
 *
 * Usage (app.config.ts): ["./plugins/withAutolinkingExclude", { exclude: ["printer-discovery"] }]
 */
const { withSettingsGradle, withPodfile } = require("expo/config-plugins");

const MARK = "// withAutolinkingExclude";

function withAutolinkingExclude(config, { exclude = [] } = {}) {
  if (!exclude.length) return config;
  const list = exclude.map((name) => JSON.stringify(name)).join(", ");

  config = withSettingsGradle(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (!src.includes(MARK)) {
      const call = "expoAutolinking.useExpoModules()";
      if (!src.includes(call)) throw new Error(`withAutolinkingExclude: "${call}" not found in settings.gradle`);
      src = src.replace(call, `expoAutolinking.exclude = [${list}] ${MARK}\n${call}`);
    }
    cfg.modResults.contents = src;
    return cfg;
  });

  config = withPodfile(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (!src.includes("withAutolinkingExclude")) {
      const re = /^(\s*)use_expo_modules!\s*$/m;
      if (!re.test(src)) throw new Error('withAutolinkingExclude: "use_expo_modules!" not found in Podfile');
      src = src.replace(re, `$1use_expo_modules!({ exclude: [${list}] }) # withAutolinkingExclude`);
    }
    cfg.modResults.contents = src;
    return cfg;
  });

  return config;
}

module.exports = withAutolinkingExclude;
