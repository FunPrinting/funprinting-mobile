// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

/** Code boundaries between the two apps (docs/CODEMAP.md). */
const restrict = (patterns) => ({ "no-restricted-imports": ["error", { patterns }] });
const app = (name) => ({ group: [`@/${name}/*`, `**/${name}/**`], message: `This code must not import from src/${name}.` });
const printerDiscovery = { group: ["**/modules/printer-discovery", "**/modules/printer-discovery/**", "printer-discovery"], message: "printer-discovery is linked into the Partner app only." };

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*", "android/*", "ios/*"],
  },
  { files: ["src/shared/**"], rules: restrict([app("customer"), app("partner"), printerDiscovery]) },
  { files: ["src/customer/**"], rules: restrict([app("partner"), printerDiscovery]) },
  { files: ["src/partner/**"], rules: restrict([app("customer")]) },
]);
