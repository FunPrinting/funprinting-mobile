/** plugins/withReleaseSigning.js: the Gradle edit picks the release key only when its Gradle property is set. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { applyReleaseSigning } = require('../../plugins/withReleaseSigning.js') as { applyReleaseSigning: (s: string) => string };

// The relevant part of the React Native 0.86 template's android/app/build.gradle.
const TEMPLATE = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}
`;

test('release buildType signs with the release key when FP_RELEASE_STORE_FILE is set, else debug', () => {
  const out = applyReleaseSigning(TEMPLATE);
  assert.match(out, /if \(findProperty\('FP_RELEASE_STORE_FILE'\)\) \{\s+release \{/);
  for (const p of ['FP_RELEASE_STORE_PASSWORD', 'FP_RELEASE_KEY_ALIAS', 'FP_RELEASE_KEY_PASSWORD']) assert.ok(out.includes(`findProperty('${p}')`));
  const debugType = out.slice(out.indexOf('buildTypes {'), out.indexOf('release {', out.indexOf('buildTypes {')));
  assert.ok(debugType.includes('signingConfig signingConfigs.debug\n'), 'debug buildType unchanged');
  assert.ok(out.includes("signingConfig findProperty('FP_RELEASE_STORE_FILE') ? signingConfigs.release : signingConfigs.debug"));
  assert.ok(out.includes("storeFile file('debug.keystore')"), 'debug keystore kept');
});

test('idempotent, and fails loudly when the template changed', () => {
  const once = applyReleaseSigning(TEMPLATE);
  assert.equal(applyReleaseSigning(once), once);
  assert.throws(() => applyReleaseSigning('android {}'), /signingConfigs/);
  assert.throws(() => applyReleaseSigning('android { signingConfigs {} }'), /release buildType/);
});
