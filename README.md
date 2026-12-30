# FunPrinting mobile

One Expo SDK 57 codebase (React Native 0.86, Expo Router) that builds two store apps. `APP_VARIANT` picks the app:

| `APP_VARIANT` | App | Android package / iOS bundle ID | Scheme | Routes |
|---|---|---|---|---|
| `customer` (default) | FunPrinting | `com.funprinting.customer` | `funprinting` | `src/customer/app` |
| `partner` | FunPrinting Partner | `com.funprinting.partner` | `funprintingpartner` | `src/partner/app` |

Each app asks only for the permissions it needs. Printer discovery (local network, Bonjour, foreground service,
the native `modules/printer-discovery` module) is in the Partner app only; the customer build does not link
`printer-discovery` (`plugins/withAutolinkingExclude.js`). Both apps install their own new APKs
(`REQUEST_INSTALL_PACKAGES`) and receive over-the-air JavaScript updates (see [Releasing](#releasing)).

```
npm install
npm run start:customer        # or start:partner (Expo dev server)
npm run android:customer      # or android:partner (development build; sign-in needs one, not Expo Go)
npx tsc --noEmit              # types
npm test                      # node --test over test/**/*.test.ts (includes both resolved app configs)
npx expo lint                 # lint, including the import boundaries between the apps
APP_VARIANT=partner npx expo config --type public   # see what one app resolves to
APP_VARIANT=customer npx expo export --platform android --output-dir /tmp/fpm-c   # bundle check
```

`ios/` and `android/` are generated (Continuous Native Generation) and not committed; configure them in
`app.config.ts` and `plugins/`. Switching variants needs `npx expo prebuild --clean`.
Add packages with `npx expo install <package>`.

Environment: `EXPO_PUBLIC_WEB_URL` / `EXPO_PUBLIC_WEB_URLS` (website and API, with failover),
`EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` (see [Sign-in](#sign-in)), and for the Partner app `EXPO_PUBLIC_WSS_URL` (job socket). `APP_VERSION` / `APP_VERSION_CODE` override the shared version
(default `2.0.0` / `200000`).

## Sign-in

Both apps sign in the same way (server contract: FunPrinting-Web `docs/APP_SIGNIN.md`; code:
`src/shared/auth/appSignIn.ts`, pure parts in `appSignInCore.ts`, form in `src/shared/components/SignInPanel.tsx`):

| Method | How |
|---|---|
| **Continue with Google** (Android) | Native account picker (Credential Manager, `react-native-nitro-google-signin`) gives a Google ID token; `POST /api/mobile/auth/google/native` |
| **Continue with Google** (iOS, or Android when the picker cannot run) | Browser: `GET /api/mobile/auth/google/start` → `funprinting://auth/callback` / `funprintingpartner://auth/callback` (state checked) → `POST /api/mobile/auth/google/exchange` |
| **Email me a code** | `POST /api/auth/send-otp { purpose: 'app_signin' }`, then the 6-digit code to `POST /api/mobile/auth/verify-otp`; resend after 30 s |
| **Sign in with the website** (customer app only, last fallback) | The older PKCE sign-in through `/customer/app-auth` |

After the user has seen Google's picker, an error is shown with its reason and "Use the browser instead" is offered;
the browser never opens on its own then (same rule as CampusFleet). For an account without a shop (`not_a_partner`) the
Partner app opens in-app registration when the server sends an `onboardingToken` (docs/PARTNER_APP.md, "Registering a
shop"), otherwise "Register your shop" (`<web>/partner`); it shows a waiting message while the shop is not approved
(`partner_pending_approval`). Every method returns each app's existing tokens, stored under the existing
SecureStore keys (`fp.customer.session.v1`, `fp.session.v2`), so refresh, sign-out and already signed-in phones are
unchanged.

The native Google library is linked on **Android only** (`react-native.config.js`); iOS uses the browser. Adding or
updating it is a native change, so it ships in a new APK, not as an OTA update. It needs no config plugin: the app
passes the web client id explicitly.

Google Cloud setup (project of the web OAuth client
`200965617243-a0b1g7ocf607o2tg1p7uq6bt8k0flfs5.apps.googleusercontent.com`, the server's `GOOGLE_CLIENT_ID`):

- The app sends that **web** client id as `webClientId` (`app.config.ts` `extra.googleWebClientId`; override with
  `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, which must equal the server's `GOOGLE_CLIENT_ID`, otherwise `wrong_audience`).
- Create one **Android** OAuth client per app in the same project:
  - package `com.funprinting.customer`, SHA-1 `5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25`
  - package `com.funprinting.partner`, SHA-1 `5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25`

  That SHA-1 is the key the APKs are signed with today (see [Releasing](#releasing)). When the signing key changes,
  add the new key's SHA-1 too. Without a matching Android client the picker fails with `DEVELOPER_ERROR`; the app
  then explains it and offers the browser and the email code.
- The Android client ids are never used in the app or sent to the server.

Native Google sign-in can only be tested on a phone with a build that contains the library (`npm run
android:customer` / `android:partner`, or a release APK); not in Expo Go.

## CI

`.github/workflows/verify.yml` runs on every push and pull request, for both variants: `npm ci`, `expo install --check`,
`tsc`, tests, lint and an Android bundle. When native code, native config or dependencies change it also runs
`expo prebuild`, `./gradlew assembleDebug` (arm64 only) and, for the Partner app, the `printer-discovery` unit tests.

`.github/workflows/build-mobile.yml` publishes releases from `main` (next section).

## Releasing

Every push to `main` that touches the apps (not docs, tests or markdown) runs **Release**
(`.github/workflows/build-mobile.yml`). Server side and file formats: FunPrinting-Web `docs/OTA.md`.

**APK or OTA, per app.** The runtime version of each app is its native fingerprint
(`runtimeVersion: { policy: "fingerprint" }`, `fingerprint.config.js`): a hash of the native dependencies, config
plugins, app config and `modules/`, not of the JavaScript. `scripts/native-plan.sh` compares it with
`runtime-<app>.txt` on the newest release that carries that app's APK:

| | Result |
|---|---|
| Different, or no APK yet | New APK. One GitHub Release `v2.0.<run>` with `FunPrinting.apk` and/or `FunPrintingPartner.apk` plus `runtime-customer.txt` / `runtime-partner.txt`. Version `2.0.<run>`, versionCode `200000 + <run>`. |
| Same | Over-the-air update: prerelease `ota-<app>-<run>` with the bundle and assets, listed in `index.json` on the prerelease `ota-index`. |

Run it by hand (Actions → Release → Run workflow) with `mode`: `auto`, `apk` (APKs for both) or `ota` (updates for both).

**In the apps.** On launch and from Settings (Partner) / Account (Customer) → "Check for updates", the app asks
`GET /api/app/latest?app=…&runtime=<Updates.runtimeVersion>&version=<APK version>`:
`apk` → download and install the new APK; `ota` → download the update, then a "Restart" banner; `none` → "You're up
to date". expo-updates also checks on its own at launch (`checkAutomatically: ON_LOAD`) and runs a downloaded update
on the next start. The banner and install are held back while the Partner phone prints a job and while a customer is
in checkout or payment. Settings shows the version and the running update id.

**Roll back an OTA update:** Actions → "Roll back OTA update" → app + update id (or `latest`). Phones go back to the
APK's own code (or the previous enabled update) within about a minute.

### Signing (secrets to add later)

| Secret | What |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | Release keystore, `base64 -w0 release.keystore` |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias |
| `ANDROID_KEY_PASSWORD` | Key password (defaults to the keystore password) |
| `OTA_SIGNING_KEY` | Private key PEM for OTA code signing (`npx expo-updates codesigning:generate`, FunPrinting-Web `docs/OTA.md`); the same key goes to the server as `OTA_SIGNING_PRIVATE_KEY`. Commit only `certs/certificate.pem`; `keys/` is git-ignored. |

**Today the APKs are signed with React Native's public debug key** (no keystore secrets), exactly like the old
`partner-mobile` builds up to v1.0.52, so installed Partner phones update in place. Each run's summary warns about it
and prints the signer. Anyone can sign with that key, so add a release key before wider distribution.
**Switching from the debug key to a release key requires one uninstall and reinstall on every phone** (Android
refuses an update signed with a different key; app data on the phone is lost, accounts are not). After that, keep the
same key forever. Turning on OTA code signing (committing `certs/certificate.pem`) is a native change, so it ships as a
new APK; from then on that APK accepts only signed updates.

## More

- [docs/CODEMAP.md](docs/CODEMAP.md): where the code lives and the rules between the apps
- [docs/CUSTOMER_APP.md](docs/CUSTOMER_APP.md): customer screens, APIs, push, maps, deep links
- [docs/PARTNER_APP.md](docs/PARTNER_APP.md): partner modes (companion, print station), design, limits
