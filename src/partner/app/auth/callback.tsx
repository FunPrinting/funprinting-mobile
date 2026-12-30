import { Redirect } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { sessionStore } from '@/partner/lib/session';
import { useStore } from '@/shared/store';

/**
 * funprintingpartner://auth/callback?code=…&state=… (Google sign-in through the browser, src/shared/auth/appSignIn.ts).
 *
 * openAuthSessionAsync() receives this link and hands it to googleBrowser(), which checks the state. This screen is
 * only rendered when the link also reaches the router (Android) or opens the app on its own; it moves straight on,
 * so it never leaves the user on a blank screen and never signs anyone in by itself.
 */
WebBrowser.maybeCompleteAuthSession();

export default function AuthCallbackScreen() {
  const { status } = useStore(sessionStore);
  return <Redirect href={status === 'signed-in' ? '/' : '/sign-in'} />;
}
