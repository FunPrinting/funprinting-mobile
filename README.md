# FunPrinting mobile

One Expo SDK 57 codebase (React Native 0.86, Expo Router) that builds two store apps. `APP_VARIANT` picks the app:

| `APP_VARIANT` | App | Android package / iOS bundle ID | Scheme | Routes |
|---|---|---|---|---|
| `customer` (default) | FunPrinting | `com.funprinting.customer` | `funprinting` | `src/customer/app` |
| `partner` | FunPrinting Partner | `com.funprinting.partner` | `funprintingpartner` | `src/partner/app` |

Each app asks only for the permissions it needs. Printer discovery (local network, Bonjour, foreground service,
the native `modules/printer-discovery` module) and in-app APK updates are in the Partner app only; the customer
build does not link `printer-discovery` (`plugins/withAutolinkingExclude.js`).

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

Environment: `EXPO_PUBLIC_WEB_URL` / `EXPO_PUBLIC_WEB_URLS` (website and API, with failover), and for the
Partner app `EXPO_PUBLIC_WSS_URL` (job socket). `APP_VERSION` / `APP_VERSION_CODE` override the shared version
(default `2.0.0` / `200000`).

## CI

`.github/workflows/verify.yml` runs on every push and pull request, for both variants: `npm ci`, `expo install --check`,
`tsc`, tests, lint and an Android bundle. When native code, native config or dependencies change it also runs
`expo prebuild`, `./gradlew assembleDebug` (arm64 only) and, for the Partner app, the `printer-discovery` unit tests.

**Releases are not set up yet.** The old apps' release workflow (`build-mobile.yml`, Partner APK to GitHub
Releases) was removed in the merge; a new release + OTA update workflow for both apps comes next.

## More

- [docs/CODEMAP.md](docs/CODEMAP.md): where the code lives and the rules between the apps
- [docs/CUSTOMER_APP.md](docs/CUSTOMER_APP.md): customer screens, APIs, push, maps, deep links
- [docs/PARTNER_APP.md](docs/PARTNER_APP.md): partner modes (companion, print station), design, limits
