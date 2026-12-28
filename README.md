# FunPrinting (customer app)

Expo SDK 57 app (React Native 0.86, Expo Router) for FunPrinting customers on Android and iOS:
scan a print shop's QR poster, upload documents or photos, choose options, pay, and follow the order.

```
npm install
npm start                 # Expo dev server; sign-in needs a development build (see below)
npm test                  # unit tests (node --test, test/*.test.ts)
npm run typecheck && npm run lint
npx expo export --platform android --output-dir /tmp/fpc-export   # bundle check
```

The app uses native modules that are not all in Expo Go and a custom `funprinting://` scheme for
sign-in, so run it as a development build: `npx expo run:android` / `npx expo run:ios`, or
`npx eas-cli@latest build --profile preview -p android` for an installable APK.
`ios/` and `android/` are generated (Continuous Native Generation); configure them in `app.json`.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `EXPO_PUBLIC_WEB_URL` | `https://funprintingstore.vercel.app` | The website and API. Setting it turns off failover. |
| `EXPO_PUBLIC_WEB_URLS` | – | Comma-separated list, tried in order (overrides the above). |

Without either, the app uses `https://funprintingstore.vercel.app`, then `https://fun-printing.vercel.app`,
then `https://www.funprinting.store`. GET requests move to the next address after a connection error or a
non-JSON 404/5xx; other requests (checkout, uploads, sign-in) only after a connection error before the
server answered, so nothing is submitted twice (`src/lib/config.ts`).

Local web server: `EXPO_PUBLIC_WEB_URL=http://192.168.1.5:3000 npx expo run:android` (Android also needs
cleartext HTTP allowed for that, which release builds do not have).

## Screens

| Route | Screen |
|---|---|
| `/` (`src/app/index.tsx`) | Scan shop QR, type a shop code, shops near you as a list or map (location), My orders |
| `/scan` | Camera QR scanner (`https://<web>/s/<code>` or a bare 6-character code) |
| `/s/[code]` | Shop: name, address, hours, small map with Directions, services grouped Documents / Finishing / Photo, Choose files / photos |
| `/order/documents` | Pick PDF, Word or image files; upload with progress; per-file colour, colour pages, sides, size, copies, binding, lamination, plastic file |
| `/order/photos` | Passport photos, ID card copy, mini prints: camera or library, crop (drag, pinch, rotate), `/api/photo-sheet` preview and low-resolution warning |
| `/order/checkout` | Contact details, pickup at shop / pickup point / home delivery (optional map pin with address search), pickup slot, online or cash at pickup, the shop's price before paying |
| `/payment/[ref]` | Opens the Razorpay payment link and waits for `/api/payments/<ref>` to be paid |
| `/orders`, `/orders/[id]` | My orders; order detail with progress, pickup time, shop contact, Chat with shop, Complete payment, pickup confirmation |
| `/account` | Sign in, sign out, email, order notifications |
| `/callback` | `funprinting://callback` sign-in return |

## Server APIs used

Customer sign-in (browser + PKCE S256, `src/lib/session.ts`, `src/lib/pkce.ts`, `src/lib/tokens.ts`):
`/customer/app-auth`, `POST /api/customer/device-auth/token | refresh | logout`, `GET /api/customer/me`.
Every customer call sends `Authorization: Bearer <accessToken>`; tokens are in SecureStore.

Orders: `GET /api/shops/{code}`, `GET /api/partners/nearby`, `POST /api/upload-presign` → PUT to R2 →
`POST /api/upload-finalize`, `POST /api/photo-sheet`, `GET /api/delivery/options`,
`GET /api/partners/{id}/slots`, `GET /api/cod/eligibility`, `POST /api/checkout`, `GET /api/payments/{ref}`,
`POST /api/orders/{id}/pay`, `GET /api/orders`, `GET /api/orders/{id}`, `POST /api/orders/{id}/collect-qr`.

There is no quote endpoint: `POST /api/checkout` creates the order (unpaid) and returns its price, which the
checkout screen shows before the customer opens the payment page. Razorpay's `callback_url` points at the
website, so after paying the app polls `GET /api/payments/{ref}` instead of waiting for a redirect.

## Push notifications

`expo-notifications` (config plugin in `app.json`: icon `assets/notification-icon.png`, default channel
`orders`). Android channels: `orders` (high importance) and `chat`. The app never asks on first launch: it
offers notifications on the order screen after an order is placed and in Account ("Get told when your
prints are ready"); the system prompt appears only after the customer taps "Turn on notifications".

Setup before push works:

1. Link the project to EAS once: `npx eas-cli@latest init`. This writes `expo.extra.eas.projectId` to
   `app.json`; `getExpoPushTokenAsync` needs it (`src/lib/push.ts`, `easProjectId()`). Commit the change.
2. Android: FCM credentials. Add the Firebase `google-services.json` (`expo.android.googleServicesFile`)
   and upload the FCM V1 service-account key with `npx eas-cli@latest credentials -p android`.
   iOS: let EAS create the APNs key on the first `eas build -p ios`.
3. Build a development or store build and test on a real phone (Expo Go on Android has no remote push).

Server contract (bearer session):

- `POST /api/customer/push-token` `{ token, platform: 'ios' | 'android' }` after the customer allows
  notifications, after sign-in when already allowed, when the Expo token changes, and once a week.
- `DELETE /api/customer/push-token` `{ token }` on sign-out, before the session is ended.
- Notification `data`: `{ url, kind, orderId?, conversationId? }`. Send order updates on channel `orders`
  with `kind: 'order…'` and `orderId`; tapping opens `/orders/<orderId>`. Chat messages go on channel `chat`
  with `kind: 'chat…'` and `conversationId`; tapping opens `<web>/chat/<conversationId>` in the in-app browser.
  `url` is followed only when it is `funprinting://…`, an in-app route (`/`, `/orders`, `/orders/<id>`,
  `/s/<code>`, `/account`) or `https://` on one of the app's web hosts (`src/lib/notificationLinks.ts`).
- In the foreground notifications show as banners; an order notification reloads that order's screen if open.

## Maps

`@maplibre/maplibre-react-native` (as in CampusFleet) with OpenFreeMap tiles, `liberty` in light mode and
`dark` in dark mode (`src/lib/geo.ts` `MAP_STYLE`); no Google Maps and no API keys. Attribution
(OpenFreeMap, OpenMapTiles, OpenStreetMap) is shown on every map. When the native map is missing (Expo Go),
crashes or cannot load its style, the screens fall back: the home list, the shop's Directions button, and the
typed delivery address. Directions open the phone's maps app (`geo:` on Android, `maps.apple.com` on iOS).
Checkout address search: `GET /api/geo/geocode?q=` (on submit only) and `GET /api/geo/reverse-geocode?lat&lng`
for a pin placed on the map; the pin is sent as `delivery.location`.

## Deep links: values the website needs

The app opens `https://funprintingstore.vercel.app/s/*` and `/orders/*` (Android App Links with
`autoVerify`, iOS Universal Links via `applinks:funprintingstore.vercel.app`, see `app.json`). The website
serves `/.well-known/assetlinks.json` and `/.well-known/apple-app-site-association` from these env vars
(FunPrinting-Web `src/lib/shops/appLinks.ts`):

| Web env var | Value |
|---|---|
| `ANDROID_APP_PACKAGE` | `com.funprinting.customer` (default) |
| `ANDROID_SHA256_CERT_FINGERPRINTS` | SHA-256 of every signing key, comma-separated: run `npx eas-cli@latest credentials -p android`, pick the build profile, copy **SHA256 Fingerprint**. Add the Google Play app-signing key too (Play Console → Setup → App signing) once the app is on Play. |
| `APPLE_TEAM_ID` | The 10-character Team ID from developer.apple.com → Membership |
| `IOS_BUNDLE_ID` | `com.funprinting.customer` (default) |

Android verifies the links when the app is installed; iOS fetches the association file at install and on
App Store updates. Check on a device with
`adb shell pm get-app-links com.funprinting.customer` (Android) or by tapping a link in Notes (iOS).
A different domain needs both `app.json` (`intentFilters` hosts, `associatedDomains`) and the web's
`NEXT_PUBLIC_SHOP_LINK_BASE` changed, then a new native build.

## Code map

| Path | What |
|---|---|
| `src/app/` | Routes (every file is a screen) |
| `src/components/ui.tsx`, `controls.tsx`, `Cropper.tsx` | Shared UI, option chips and stepper, the photo cropper |
| `src/theme.ts` | Design tokens (same as the partner app) |
| `src/lib/config.ts` | Web addresses and failover |
| `src/lib/session.ts`, `tokens.ts`, `pkce.ts` | Sign-in, token refresh, API calls |
| `src/lib/links.ts` | Shop QR / link parsing |
| `src/lib/catalog.ts`, `checkout.ts` | Shop products, selection rules, checkout body builder |
| `src/lib/cropMath.ts`, `photoContract.ts` | Port of the web's crop maths and photo-sheet contract |
| `src/lib/uploads.ts`, `data.ts` | Uploads and typed API calls |
| `src/lib/push.ts`, `pushRegistration.ts`, `notificationLinks.ts`, `notificationRouting.ts` | Push permission, token registration, notification tap routing |
| `src/lib/geo.ts`, `src/components/maps/` | Map helpers (markers, bounds, directions, geocoding) and MapLibre components |
| `test/` | Node unit tests for the pure modules |
