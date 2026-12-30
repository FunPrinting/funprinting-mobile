import fs from "node:fs";
import path from "node:path";
/**
 * Two store apps from one codebase (docs/CODEMAP.md "App variants").
 *
 *   APP_VARIANT=customer (default)  FunPrinting          com.funprinting.customer  order prints, track orders
 *   APP_VARIANT=partner             FunPrinting Partner  com.funprinting.partner   print shops: jobs, printers, chat
 *
 * Each app asks only for what its users need. Printer discovery (local network, Bonjour, foreground service,
 * the native printer-discovery module) and in-app APK updates (REQUEST_INSTALL_PACKAGES) are in the Partner app only.
 * The settings per variant are copied 1:1 from the former customer-mobile and partner-mobile app.json files.
 */
import { existsSync } from "node:fs";
import type { ConfigContext, ExpoConfig } from "expo/config";

export type Variant = "customer" | "partner";
export const variant: Variant = process.env.APP_VARIANT === "partner" ? "partner" : "customer";

/** One version for both apps. CI overrides with APP_VERSION / APP_VERSION_CODE (for example from the run number). */
const VERSION = process.env.APP_VERSION || "2.0.0";
const VERSION_CODE = Number(process.env.APP_VERSION_CODE || 200000);

/** Modules under modules/ that one variant must not link (see plugins/withAutolinkingExclude.js). */
const CUSTOMER_AUTOLINKING_EXCLUDE = ["printer-discovery"];

type Plugin = string | [string, Record<string, unknown>];

/**
 * Expo (EAS) projects, one per app: push tokens and push credentials (FCM / APNs) belong
 * to a project. Created with `APP_VARIANT=<v> npx eas-cli init`.
 */
const EXPO_OWNER = "adityapandey-dev";
const EAS_PROJECT_ID: Record<"customer" | "partner", string> = {
  customer: "2e9cbd83-3e20-4bd5-8c8e-fab37cf7aac3",
  partner: "1c88532a-b1f2-4ad9-b7bf-2bbdc8d9b3ca",
};

/**
 * Firebase (project funprinting-store) for Android push notifications; one google-services.json lists
 * both apps. It is not committed (public repo): CI writes it from the GOOGLE_SERVICES_JSON secret, and
 * locally copy it to the repo root. Without the file the build still works, only push is off.
 */
const GOOGLE_SERVICES = fs.existsSync(path.join(__dirname, "google-services.json"))
  ? { googleServicesFile: "./google-services.json" }
  : {};

/**
 * Native Google sign-in (Android account picker, react-native-nitro-google-signin): the WEB OAuth client id the
 * server checks as the ID token audience (FunPrinting-Web GOOGLE_CLIENT_ID, docs/APP_SIGNIN.md). Public, not a
 * secret. Override with EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID; anything that is not a Google client id is ignored.
 * No config plugin for the library: on Android it would only add the Google Services Gradle setup (Expo already
 * applies it from android.googleServicesFile, and an explicit webClientId does not need it), and it throws when
 * google-services.json is missing. The library is Android-only (react-native.config.js); iOS uses the browser.
 */
const DEFAULT_GOOGLE_WEB_CLIENT_ID = "200965617243-a0b1g7ocf607o2tg1p7uq6bt8k0flfs5.apps.googleusercontent.com";
export const GOOGLE_WEB_CLIENT_ID = (() => {
  const raw = (process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || "").trim();
  return /^[\w-]+\.apps\.googleusercontent\.com$/.test(raw) ? raw : DEFAULT_GOOGLE_WEB_CLIENT_ID;
})();

function shared(): Omit<ExpoConfig, "name" | "slug"> {
  return {
    version: VERSION,
    orientation: "portrait",
    userInterfaceStyle: "automatic",
    ios: {
      supportsTablet: true,
      buildNumber: String(VERSION_CODE),
      config: { usesNonExemptEncryption: false },
    },
    android: { versionCode: VERSION_CODE },
    experiments: { typedRoutes: true },
  };
}

function icons(v: Variant) {
  const dir = `./assets/${v}`;
  return {
    icon: `${dir}/icon.png`,
    adaptiveIcon: {
      backgroundColor: "#E6F4FE",
      foregroundImage: `${dir}/android-icon-foreground.png`,
      backgroundImage: `${dir}/android-icon-background.png`,
      monochromeImage: `${dir}/android-icon-monochrome.png`,
    },
  };
}

/**
 * Over-the-air JavaScript updates from our own server (FunPrinting-Web /api/ota/manifest, docs/OTA.md there;
 * files on GitHub Releases of this repo). Same setup as CampusFleet: the app checks on launch, downloads in the
 * background and runs the new code on the next launch (or now, from the "Restart" banner).
 * Runtime version = native fingerprint (fingerprint.config.js), so an update only reaches APKs it matches.
 * Code signing turns on when certs/certificate.pem exists (then unsigned updates are refused); none exists yet.
 */
export const UPDATES_HOST = "https://funprintingstore.vercel.app";
function withUpdates(cfg: ExpoConfig, v: Variant): ExpoConfig {
  const cert = "./certs/certificate.pem";
  const signed = existsSync(cert);
  return {
    ...cfg,
    runtimeVersion: { policy: "fingerprint" },
    updates: {
      url: `${UPDATES_HOST}/api/ota/manifest?app=${v}`,
      enabled: true,
      checkAutomatically: "ON_LOAD",
      fallbackToCacheTimeout: 0,
      ...(signed ? { codeSigningCertificate: cert, codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" } } : {}),
    },
  };
}
/** Former customer-mobile/app.json. */
function customer(): ExpoConfig {
  const base = shared();
  const { icon, adaptiveIcon } = icons("customer");
  const host = "funprintingstore.vercel.app";
  const plugins: Plugin[] = [
    ["expo-router", { root: "src/customer/app" }],
    "expo-secure-store",
    "expo-status-bar",
    "expo-web-browser",
    [
      "expo-camera",
      {
        cameraPermission: "The camera scans the QR code on a print shop's poster and takes photos you want printed.",
        recordAudioAndroid: false,
      },
    ],
    [
      "expo-image-picker",
      {
        photosPermission: "Choose photos from your library to print as passport photos, ID card copies or mini prints.",
        cameraPermission: "The camera scans the QR code on a print shop's poster and takes photos you want printed.",
        microphonePermission: false,
      },
    ],
    [
      "expo-location",
      { locationWhenInUsePermission: "Your location is used only to show print shops near you and check home delivery." },
    ],
    "expo-font",
    [
      "expo-notifications",
      { icon: "./assets/customer/notification-icon.png", color: "#4F46E5", defaultChannel: "orders" },
    ],
    "@maplibre/maplibre-react-native",
    ["./plugins/withAutolinkingExclude", { exclude: CUSTOMER_AUTOLINKING_EXCLUDE }],
    "./plugins/withReleaseSigning",
  ];
  return {
    ...base,
    name: "FunPrinting",
    slug: "funprinting-customer",
    owner: EXPO_OWNER,
    scheme: "funprinting",
    icon,
    ios: {
      ...base.ios,
      bundleIdentifier: "com.funprinting.customer",
      associatedDomains: [`applinks:${host}`],
    },
    android: {
      ...base.android,
      package: "com.funprinting.customer",
      ...GOOGLE_SERVICES,
      adaptiveIcon,
      // Installs its own new APK (in-app updater, src/shared/updates); the app is sideloaded from GitHub Releases.
      permissions: ["REQUEST_INSTALL_PACKAGES"],
      blockedPermissions: ["android.permission.RECORD_AUDIO"],
      intentFilters: [
        {
          action: "VIEW",
          autoVerify: true,
          data: [
            { scheme: "https", host, pathPrefix: "/s/" },
            { scheme: "https", host, pathPrefix: "/orders/" },
          ],
          category: ["BROWSABLE", "DEFAULT"],
        },
      ],
    },
    plugins,
    extra: { appVariant: "customer" satisfies Variant, googleWebClientId: GOOGLE_WEB_CLIENT_ID, eas: { projectId: EAS_PROJECT_ID.customer } },
  };
}

/** Former partner-mobile/app.json. */
function partner(): ExpoConfig {
  const base = shared();
  const { icon, adaptiveIcon } = icons("partner");
  const plugins: Plugin[] = [
    ["expo-router", { root: "src/partner/app" }],
    "expo-secure-store",
    "expo-web-browser",
    [
      "expo-location",
      { locationWhenInUsePermission: "Your location is used only to place your shop on the customer map." },
    ],
    ["expo-build-properties", { android: { usesCleartextTraffic: true } }],
    ["expo-notifications", { color: "#4F46E5", defaultChannel: "orders" }],
    "@maplibre/maplibre-react-native",
    "./plugins/withReleaseSigning",
  ];
  return {
    ...base,
    name: "FunPrinting Partner",
    slug: "partner-mobile",
    owner: EXPO_OWNER,
    scheme: "funprintingpartner",
    icon,
    ios: {
      ...base.ios,
      bundleIdentifier: "com.funprinting.partner",
      infoPlist: {
        NSLocalNetworkUsageDescription:
          "Finds Wi-Fi printers on your network so this phone can print your shop's orders.",
        NSBonjourServices: ["_ipp._tcp", "_ipps._tcp"],
        NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      },
    },
    android: {
      ...base.android,
      package: "com.funprinting.partner",
      ...GOOGLE_SERVICES,
      permissions: [
        "REQUEST_INSTALL_PACKAGES",
        "INTERNET",
        "ACCESS_WIFI_STATE",
        "CHANGE_WIFI_MULTICAST_STATE",
        "FOREGROUND_SERVICE",
        "FOREGROUND_SERVICE_CONNECTED_DEVICE",
        "FOREGROUND_SERVICE_DATA_SYNC",
        "WAKE_LOCK",
        "POST_NOTIFICATIONS",
      ],
      adaptiveIcon,
    },
    plugins,
    extra: { appVariant: "partner" satisfies Variant, googleWebClientId: GOOGLE_WEB_CLIENT_ID, eas: { projectId: EAS_PROJECT_ID.partner } },
  };
}

export default (_ctx: ConfigContext): ExpoConfig => withUpdates(variant === "partner" ? partner() : customer(), variant);
