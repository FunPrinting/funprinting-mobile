/**
 * Sign-in form for both apps (customer Account / sign-in screen, partner sign-in screen):
 *   "Continue with Google"  native account picker on Android, browser on iOS (src/shared/auth/appSignIn.ts)
 *   "Email me a code"       email → 6-digit code, resend after 30 s
 * After a native Google error it offers "Use the browser instead". The partner errors not_a_partner and
 * partner_pending_approval link to the website (register the shop / its dashboard).
 * `onError` lets the app handle an error itself (partner: not_a_partner with an onboarding token opens registration);
 * when it returns true the panel shows nothing.
 * `websiteSignIn` (customer app) adds the older browser sign-in through the website as a last fallback.
 */
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { continueWithGoogle, googleBrowser, sendCode, verifyCode, type SignInError, type SignInTarget } from '@/shared/auth/appSignIn';
import { applyLink, cleanCode, isSixDigitCode, isValidEmail, normalizeEmail, RESEND_SECONDS } from '@/shared/auth/appSignInCore';
import { Banner, Button, Field } from '@/shared/components/ui';
import { getActiveWebUrl } from '@/shared/config';
import { space, type, useTheme } from '@/shared/theme';

type Busy = 'google' | 'browser' | 'send' | 'verify' | 'website' | null;

export function SignInPanel({
  target,
  onSignedIn,
  websiteSignIn,
  onError,
}: {
  /** The app and its session store (signInTarget from that app's lib/session.ts). */
  target: SignInTarget;
  onSignedIn?: () => void;
  websiteSignIn?: () => Promise<{ ok: true } | { ok: false; error?: string }>;
  /** Return true when the app handled the error (the panel then shows nothing). */
  onError?: (error: SignInError) => boolean;
}) {
  const { colors } = useTheme();
  const [step, setStep] = useState<'start' | 'code'>('start');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<SignInError | null>(null);
  const [resendIn, setResendIn] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  /** Runs one sign-in action; the screen may unmount on success (the session store switches screens). */
  const run = async (kind: Exclude<Busy, null>, fn: () => Promise<{ ok: boolean; error?: SignInError | null }>) => {
    setBusy(kind);
    setError(null);
    try {
      const r = await fn();
      if (r.ok) {
        onSignedIn?.();
        return true;
      }
      if (r.error && onError?.(r.error)) return false;
      if (mounted.current && r.error) setError(r.error);
      return false;
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const onGoogle = () =>
    run('google', async () => {
      const o = await continueWithGoogle(target);
      return o.kind === 'signed-in' ? { ok: true } : { ok: false, error: o.kind === 'error' ? o.error : null };
    });

  const onBrowser = () =>
    run('browser', async () => {
      const r = await googleBrowser(target);
      return r.ok ? r : { ok: false, error: r.error ?? null };
    });

  const onSend = () => {
    if (!isValidEmail(email)) {
      setError({ code: 'invalid_email', message: 'Enter a valid email address.' });
      return;
    }
    return run('send', async () => {
      const r = await sendCode(email);
      if (!r.ok) return r;
      if (mounted.current) {
        setStep('code');
        setCode('');
        setResendIn(RESEND_SECONDS);
      }
      // Not signed in yet
      return { ok: false };
    });
  };

  const onVerify = () => {
    if (!isSixDigitCode(code)) {
      setError({ code: 'invalid_code_format', message: 'Enter the 6-digit code from the email.' });
      return;
    }
    return run('verify', () => verifyCode(target, email, code));
  };

  const onWebsite = websiteSignIn
    ? () =>
        run('website', async () => {
          const r = await websiteSignIn();
          return r.ok ? { ok: true } : { ok: false, error: r.error ? { code: 'website', message: r.error } : null };
        })
    : undefined;

  const disabled = busy !== null;
  const applyTitle = error?.code === 'not_a_partner' ? 'Register your shop' : error?.code === 'partner_pending_approval' ? 'Open your shop dashboard' : undefined;

  return (
    <View style={{ gap: space.md }}>
      {error ? (
        <Banner
          tone={error.code === 'partner_pending_approval' ? 'warning' : 'danger'}
          title={error.code === 'not_a_partner' ? 'No print shop yet' : error.code === 'partner_pending_approval' ? 'Waiting for approval' : 'Sign-in failed'}
          message={error.message}
          action={
            error.applyPath && applyTitle ? (
              <Button
                title={applyTitle}
                variant="plain"
                onPress={() => WebBrowser.openBrowserAsync(applyLink(getActiveWebUrl(), error.applyPath!)).catch(() => undefined)}
                style={{ alignSelf: 'flex-start', paddingHorizontal: 0 }}
              />
            ) : undefined
          }
        />
      ) : null}

      {step === 'start' ? (
        <>
          <Button
            title="Continue with Google"
            loading={busy === 'google'}
            disabled={disabled}
            onPress={onGoogle}
            icon={{ ios: 'person.crop.circle', android: 'account_circle' }}
          />
          {error?.offerBrowser && Platform.OS === 'android' ? (
            <Button title="Use the browser instead" variant="secondary" loading={busy === 'browser'} disabled={disabled} onPress={onBrowser} />
          ) : null}

          <Text style={[type.footnote, { color: colors.textTertiary, textAlign: 'center' }]}>or sign in with a code sent to your email</Text>
          <Field
            label="Email address"
            value={email}
            onChangeText={setEmail}
            placeholder="name@example.com"
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            textContentType="emailAddress"
            returnKeyType="send"
            editable={!disabled}
            onSubmitEditing={onSend}
          />
          <Button
            title="Email me a code"
            variant="secondary"
            loading={busy === 'send'}
            disabled={disabled || !email.trim()}
            onPress={onSend}
            icon={{ ios: 'envelope', android: 'mail' }}
          />
        </>
      ) : (
        <>
          <Text style={[type.subhead, { color: colors.textSecondary }]}>
            We sent a 6-digit code to {normalizeEmail(email)}. It works for 10 minutes.
          </Text>
          <Field
            label="6-digit code"
            value={code}
            onChangeText={(v) => setCode(cleanCode(v))}
            placeholder="123456"
            keyboardType="number-pad"
            maxLength={6}
            autoFocus
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            returnKeyType="go"
            editable={!disabled}
            onSubmitEditing={onVerify}
            style={{ fontSize: 24, letterSpacing: 8, textAlign: 'center', fontVariant: ['tabular-nums'] }}
          />
          <Button title="Sign in" loading={busy === 'verify'} disabled={disabled || code.length !== 6} onPress={onVerify} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap', gap: space.sm }}>
            <Button
              title={resendIn > 0 ? `Resend code in ${resendIn} s` : 'Resend code'}
              variant="plain"
              loading={busy === 'send'}
              disabled={disabled || resendIn > 0}
              onPress={onSend}
              style={{ paddingHorizontal: 0 }}
            />
            <Button
              title="Use a different email"
              variant="plain"
              disabled={disabled}
              onPress={() => {
                setStep('start');
                setCode('');
                setError(null);
              }}
              style={{ paddingHorizontal: 0 }}
            />
          </View>
        </>
      )}

      {onWebsite && step === 'start' ? (
        <View style={{ gap: space.xs, marginTop: space.md }}>
          <Button title="Sign in with the website" variant="plain" loading={busy === 'website'} disabled={disabled} onPress={onWebsite} />
          <Text style={[type.caption, { color: colors.textTertiary, textAlign: 'center' }]}>Only if Google and email codes don’t work. Your browser opens.</Text>
        </View>
      ) : null}
    </View>
  );
}
