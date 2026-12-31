# FunPrinting Partner (mobile)

Expo SDK 57 app for print shops (Android and iOS), built with Expo Router.

```
npm install
npm start                 # Expo dev server (sign-in needs a development build or a release build)
npm test                  # unit tests (IPP encoding, job decisions) with node --test
npm run typecheck && npm run lint
EXPO_PUBLIC_WEB_URL=http://192.168.1.5:3000 EXPO_PUBLIC_WSS_URL=http://192.168.1.5:8080 npm start   # local servers
```

Releases: the old `build-mobile.yml` APK workflow was removed in the merge; a new release workflow comes next (see the README).

## What the app does

| Tab | Purpose |
|---|---|
| **Jobs** | The shop's live print jobs: orders to accept or decline (manual-acceptance shops), the job printing on this phone, jobs waiting, jobs on other devices. The tab shows a badge with the number of orders to accept. |
| **Orders** | All orders (Open / Done / All). Tap an order to move it on: printed, ready for pickup, delivered, completed. |
| **Shop** | Earnings, taking orders on/off, "accept each order first", services and prices (printing, binding, lamination, scanning, photocopying, plastic files, photo prints), delivery channels, phone numbers, map location, delivery points, COD, AI assistant, pickup slots. |
| **Settings** | Companion or print station, printer setup and test page, pause/resume the desktop app, signed-in devices, updates (Android), sign out. |

### Companion (default)
Sees and manages orders; the shop's desktop app prints them.

### Print station
The phone takes one job at a time from the shop's queue and prints it while the app is open (the screen stays on). It shares the queue with the shop's other devices.

| Printer | Platform | How |
|---|---|---|
| Wi-Fi printer (IPP) | Android | The file goes straight to the printer (`ipp://<address>:631/ipp/print`) with copies, sides, colour and paper size; the app waits until the printer reports the job completed. "Connect" reads the printer's capabilities first. |
| AirPrint printer | iOS | Chosen once; later jobs print without a dialog. iOS applies the printer's own colour and double-sided settings. |
| System print dialog | both | Each file opens the print dialog; the shop confirms it printed. |

Jobs this phone can't print stay in the queue for the desktop app, with the reason shown: Word files, or options the printer lacks (double-sided, colour, A3). Mixed-colour files print in colour.

## Design

Follows the platform guidelines current for iOS 26 and Android 16:
- **System navigation:** native tab bar (`expo-router/unstable-native-tabs`): Liquid Glass on iOS 26, Material navigation bar on Android, minimises on scroll. Large titles in native stack headers.
- **Icons:** SF Symbols on iOS and Material Symbols on Android (`expo-symbols`).
- **Colour:** neutral system surfaces; brand indigo only on content. Light and dark mode follow the system. Text contrast 4.5:1 or more.
- **Type:** iOS text-style sizes (Body 17, Large Title 34); scales with the system font size.
- **Accessibility:** touch targets at least 48 dp / 44 pt; every control has a role and label.
- **Feedback:** haptics on buttons and switches; pull to refresh; empty states and banners that say what to do next.

## How it works

- **Sign-in:** Google (native account picker on Android, browser on iOS via `funprintingpartner://auth/callback`) or an email code (README "Sign-in", FunPrinting-Web `docs/APP_SIGNIN.md`). An account without a shop sees its team invitations, if any (see **Team invitations, the invitee** below), and otherwise registers in the app (see **Registering a shop** below); with an older server that sends no `onboardingToken`, it gets "Register your shop" (`<web>/partner`) instead. A shop waiting for approval gets a message at sign-in. Every method returns a 15-minute access token and a 30-day refresh token, refreshed through `/api/partner/device-auth/token` as before. The older browser PKCE sign-in (`/partner/desktop-auth`, `signIn()` in `src/partner/lib/session.ts`) still works but is no longer on the screen. Tokens are kept in SecureStore and are not restored to a new phone. Server side: FunPrinting-Web `docs/PARTNER_AUTH.md`.
- **Jobs:** `/api/partner/v1/jobs`, refreshed on connect, on `jobs:available` from the socket, when the app returns to the foreground and every minute. Server side: `docs/PRINT_JOBS.md`.
- **Push notifications** (`src/partner/lib/push.ts`): for when the app is closed; the socket still drives the print station while it is open. The partner turns them on from the card on the Jobs tab or in Settings (never asked at launch). The Expo push token is sent to `POST /api/partner/push-token` with `{ token, platform, pushPrefs: { newOrders, chat } }`, again when the token changes, and removed with `DELETE /api/partner/push-token` before sign-out. Android channels: `orders` (high) and `chat` (default). The server sends `data: { url, kind, orderId?, conversationId? }`; a tap opens Orders or Messages (`src/partner/lib/notificationLinks.ts` accepts only in-app paths, `funprintingpartner://` and https links to our web hosts).
  - **Setup:** the token needs the EAS project id as `extra.eas.projectId` in the `partner()` config in `app.config.ts`. Run `APP_VARIANT=partner npx eas-cli@latest init` once to create the project, then add the printed id there (EAS cannot edit a dynamic config). Android push also needs a Firebase project: add its `google-services.json` and set `android.googleServicesFile` in the `partner()` config (the token call fails without it), and upload the FCM V1 credentials to EAS (`npx eas-cli@latest credentials`, see https://docs.expo.dev/push-notifications/fcm-credentials/); iOS needs an APNs key (EAS asks on the first build). Without a project id, Settings says notifications are not set up in this build.
- **Maps** (`src/partner/components/MapPickerModal.tsx`): native MapLibre (`@maplibre/maplibre-react-native`) with the OpenFreeMap `liberty` style (`dark` in dark mode). Address search and the address under the pin use the web API (`/api/geo/geocode`, `/api/geo/reverse-geocode`, `src/shared/maps/geocode.ts`). If the native map can't load, the partner types the latitude and longitude.
- **Registering a shop** (`src/partner/app/register/`, rules in `src/partner/lib/onboarding.ts`, I/O in `src/partner/lib/onboardingClient.ts`): sign-in answers 403 `not_a_partner` with `onboardingToken`, `email`, `name`. The sign-in screen keeps that ticket in memory (`onboardingStore`) and the root layout's guards switch to the register stack: 1) shop name, owner (prefilled from `name`), mobile number; 2) map pin (`MapPickerModal`, geocoding without a session) or "Use my location", reverse-geocode prefills the address, 6-digit pincode, then `POST /api/partner/register` with `Authorization: Bearer <onboardingToken>`. Its `session` is stored exactly like a sign-in (`signedInWith`), and the register stack stays up (no way back) for 3) payouts (UPI or bank, or "Skip for now"; cash orders work without) and 4) "Your shop is submitted for approval" → the tabs. A 401 `invalid_token` or 409 `already_partner` goes back to sign-in with a message.
- **Team invitations, the invitee** (`src/partner/app/invitations.tsx`, rules in `src/partner/lib/invites.ts`, I/O `acceptInvitation` / `declineInvitation` in `onboardingClient.ts`): the `not_a_partner` body may also carry `invites: [{ id, shopName, invitedBy, expiresAt }]` (absent or empty on older servers → straight to registering). With any, the root layout shows the Invitations screen first (`onboardingStore.choosing`): a card per invitation, "<invitedBy or 'The owner'> invited you to <shopName>" and "Expires <date>", with Accept and Decline, plus "Register my own shop instead" (the register stack, whose first step then offers "Back to invitations") and Cancel. Accept → `POST /api/partner/invites/accept { id }` with `Authorization: Bearer <onboardingToken>`; the returned `session` is stored with `signedInWith` like register, onboarding ends and the tabs open on that shop. Decline → `POST /api/partner/invites/decline { id }`; the card goes, and with none left the register stack shows. Errors: 410 `invite_expired` ("This invitation has expired. Ask the owner to send a new one.") and 404 `invite_not_found` remove the card and show the message (on Decline they count as declined); 403 `wrong_email`, 409 `email_in_use` / `team_full`, 429 and 5xx keep the card with a message; 401 `invalid_token` / `onboarding_expired` and 409 `already_partner` go back to sign-in with a message.
- **Payouts** (`/api/partner/payout`, `src/partner/components/PayoutForm.tsx`): UPI ID or bank account (account number twice, IFSC, holder's name). The server creates the Razorpay Route linked account; the partner needs no Razorpay account. The app sends the raw values once and keeps only the server's masked `display` and `status` (Active / Verifying, bank takes about 15 minutes / Failed with the reason). The fields turn off autofill and keyboard learning, the confirm field is masked with paste off, and the values are cleared after saving and when the form closes. Settings → Payouts shows the current one and "Change". The Jobs tab shows a banner while the shop waits for approval (`/api/partner/profile` `isActive: false`) and one when no payout is set.
- **Photo prints** (Shop tab, `src/partner/components/PhotoServicesSection.tsx`, rules in `src/partner/lib/photoServices.ts`): Passport photos (4, 6 or 8 on one sheet of photo paper), ID card copy (front and back on one sheet, 1, 2 or 4 cards) and Mini prints (2, 4 or 6 on one sheet). Each has a switch and, when on, a price per sheet (₹0–1,00,000) that must be filled in before saving. Read from `partner.servicesOffered.photo` and `partner.pricing.photo` (shops without them start off with empty prices) and saved with the rest of the Shop tab as `servicesOffered.photo: { passport, idCard, miniPrints }` and `pricing.photo: { passportSheet, idCardSheet, miniPrintSheet }`; a price is only sent when it is a valid number.
- **Shop name** (Settings → Shop name, `src/partner/components/ShopNameSection.tsx`): the owner renames the shop, 2–80 characters (spaces collapsed), with `POST /api/partner/profile { businessName }`. 400 `invalid_name` shows the server's text under the field, 403 `owner_only` says only the owner can. The name is kept in `profileStore` (`src/partner/lib/teamClient.ts`); after a rename Settings reloads the shop list, and the Shop tab and QR posters show the new name the next time they open (the server renames the first shop too). Members see the name without "Rename".
- **Team** (Settings → Team, `src/partner/components/TeamSection.tsx`, rules in `src/partner/lib/team.ts`, server FunPrinting-Web `docs/PARTNER_TEAM.md`): people join by invitation; nobody is added until they accept. `GET /api/partner/profile` returns `role: 'owner' | 'member'`; a missing role (older server) is treated as owner and the server still enforces owner-only calls. `GET /api/partner/team` gives the owner, the members with the date added, the pending `invites` (`{ email, invitedAt, expiresAt, expired }`, owner only; members get `[]`) and the limit. The count ("3 of 5") is members plus pending invitations. The owner types an email under "Invite by email" (`POST /api/partner/team { email }`, checked first: valid, not the owner, not already a member, team not full; an email that already has an invitation is allowed because it is a resend). 201 shows "Invitation sent to x", 200 (an existing invitation sent again with a new link and 7 days) "Invitation sent again to x". "Pending invitations" lists each email with "Expires <date>" or "Expired", Resend (the same POST) and Cancel (`DELETE /api/partner/team { email }`, after a confirm). Members are removed with the same `DELETE`, after a confirm. A member sees the list read-only and "Leave this shop" (`DELETE` with their own email, then this phone signs out). The own email comes from the app sign-in body (`user.email`, kept in the session as `email` and carried over refreshes); for older sessions without it, the member types it. Errors: 400 `invalid_email` / `team_full`, 403 `owner_only`, 404 `not_member`, 409 `already_member` / `email_in_use`, 429, each with its own message. Footer: "We email them an invitation. Once they accept, they sign in with that email (code or Google). They can manage orders and messages, but not payouts, the team or the shop name."
- **Owner and member:** members don't get the payout form, "Change", or the Jobs tab's "Add UPI or bank" banner; Settings → Payouts shows the masked account read-only with "Only the owner can change the payout account" (`/settings/payout` shows the same note). They don't see team management, rename or "Delete shop". A removed member's next refresh fails (400/401/403) and the app signs out with the server's message, as for any ended session.
- **Deleting** (Settings → Delete, `src/partner/components/DeleteSection.tsx`, shared `src/shared/components/DangerZone.tsx`, rules in `src/shared/lib/accountDeletion.ts`): each action opens in place with what happens and a field that must match before the button turns on.
  - "Delete shop" (owner): type the shop name (case and extra spaces don't matter) → `POST /api/partner/delete { confirm: '<shop name as the server has it>' }`. The shop closes, QR codes stop working, past orders stay anonymised for tax records, the account stays as a customer account.
  - "Delete my account" (everyone): type `DELETE` → `POST /api/account/delete { confirm: 'DELETE' }` with the partner bearer token. For an owner this deletes the shop too; a member is removed from the team.
  - On 200 `{ success: true }` the phone hands back any printing job and signs out locally (`signOutLocally` in `session.ts`, no server call), and the sign-in screen says what happened. Errors `{ success: false, code, error }`: 400 `confirm_required` / `confirm_mismatch`, 403 `owner_only`, 409 `orders_in_progress` (the server's own text is shown), 429, 401.
  - "How account deletion works" opens `<web>/account/delete` on the host the app is connected to (`getActiveWebUrl()`).
- **Errors** go to the web app's error log (`/api/errors`, shown in `/admin/errors`).

## Limits

- The print station prints only while the app is open in the foreground. Expo has no foreground-service module, so Android may pause the app in the background; jobs then wait in the queue (or go to the desktop app) and nothing is lost.
- Android sends files to Wi-Fi printers over plain HTTP on the local network (IPP), so the app allows cleartext traffic. All FunPrinting API calls use HTTPS.
- Push notifications need a development or release build on a real phone (not Expo Go, not a simulator without push support).

## Layout

See [CODEMAP.md](CODEMAP.md). Commands for both apps are in the [README](../README.md).
