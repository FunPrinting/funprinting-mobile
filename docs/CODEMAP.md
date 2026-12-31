# Code map

## App variants

`app.config.ts` reads `APP_VARIANT` (`customer` by default, or `partner`) and returns that app's name, IDs,
scheme, icons, permissions and plugins. The `expo-router` plugin's `root` points each app at its own routes.
`test/shared/variants.test.ts` checks both resolved configs.

## Layout

| Path | What |
|---|---|
| `app.config.ts` | Both app configs (copied from the former `customer-mobile` and `partner-mobile` `app.json`) |
| `fingerprint.config.js` | What the native fingerprint (OTA runtime version) covers; skips versions, scripts, docs, tests |
| `plugins/withReleaseSigning.js` | `assembleRelease` signs with the release key from Gradle properties `FP_RELEASE_*` when set, else the template debug key |
| `plugins/withAutolinkingExclude.js` | Writes `expoAutolinking.exclude` (settings.gradle) and `use_expo_modules!({ exclude })` (Podfile) during prebuild; the customer app uses it to leave out `printer-discovery` |
| `modules/printer-discovery/` | Native Expo module (Kotlin, Swift): printer search, IPP, PWG raster, foreground service. Partner only |
| `src/customer/app/` | Customer routes: home, QR scan, shop `s/[code]`, order builder, checkout, payment, orders, account |
| `src/customer/components/` | Option controls, photo cropper, push prompt, MapLibre maps |
| `src/customer/lib/` | Session (`fp.customer.session.v1`), catalogue, checkout, uploads, crop maths, links, push, errors shown to users |
| `src/partner/app/` | Partner routes: sign-in guard, `invitations.tsx` (team invitations after sign-in), `register/` (in-app shop registration and payouts), `(tabs)/` with home, orders, messages, shop, settings (`settings/payout.tsx`) |
| `src/partner/components/` | Job cards and tools, printer setup, push settings, map picker, shop QR, Shop tab photo prints section |
| `src/partner/lib/` | Session (`fp.session.v2`), onboarding (`onboarding.ts` rules, `onboardingClient.ts` register/payout/invitation calls and stores), invitations (`invites.ts` rules), photo prints (`photoServices.ts` rules for the Shop tab), team and rename (`team.ts` rules, `teamClient.ts` role/shop-name/team stores and the delete calls), jobs and socket, print station, printers, IPP, job decisions, error reporting, its own `config.ts` (adds `WSS_URL`) |
| `src/shared/` | Used by both: `theme.ts`, `components/ui.tsx`, `store.ts`, `encoding.ts`, `config.ts` (web addresses and failover), `auth/tokens.ts`, `auth/appSignIn.ts` + `auth/appSignInCore.ts` (Google and email-code sign-in; each app passes its `signInTarget`), `components/SignInPanel.tsx`, `components/DangerZone.tsx` + `lib/accountDeletion.ts` (typed-confirm delete rows, deletion rules and server errors), `maps/geocode.ts`, `api.ts` (`ApiCall` type), `updates/` (update check via `/api/app/latest`, APK install, restart banner, Settings section) |
| `scripts/` | Release CI: `native-plan.sh` (APK or OTA per app), `ota-build-update.mjs`, `ota-index.mjs`; pure parts in `scripts/lib/ota.mjs` |
| `assets/customer/`, `assets/partner/` | Icons, splash, notification icon per app |
| `test/customer/`, `test/partner/`, `test/shared/`, `test/release/` | `node --test` unit tests for the pure modules |

## Rules

- `src/shared` imports neither `src/customer` nor `src/partner`.
- `src/customer` never imports `src/partner` or `printer-discovery`; `src/partner` never imports `src/customer`.
- `npx expo lint` enforces both (`no-restricted-imports` in `eslint.config.js`).
- Imports use `@/customer/...`, `@/partner/...`, `@/shared/...` (`@/*` is `src/*`). Modules loaded by the
  node tests use relative imports with a `.ts` extension, because node does not read the `@/` alias.
- The SecureStore session keys stay as they were in the old apps, so signed-in users stay signed in after updating.
