// Native Google sign-in (react-native-nitro-google-signin, Android Credential Manager) is Android-only in both apps.
// iOS signs in with Google through the browser (ASWebAuthenticationSession), so the Nitro libraries are not linked
// into the iOS apps: no extra pods, no Google URL scheme. Same setup as CampusFleet.
module.exports = {
  dependencies: {
    "react-native-nitro-google-signin": { platforms: { ios: null } },
    "react-native-nitro-modules": { platforms: { ios: null } },
  },
};
