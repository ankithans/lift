export function credentialMessage(provider: string, failure: unknown) {
  const info = failure && typeof failure === 'object' ? failure : {};
  const name = 'name' in info && typeof info.name === 'string' ? info.name : '';
  if (provider === 'apple') {
    if (['NetworkError', 'NotAllowedError', 'AbortError'].includes(name)) return '';
    return 'Apple sign-in didn’t finish. Try again or continue with email.';
  }

  const android = 'android' in info ? info.android : undefined;
  const type = android && typeof android === 'object' && 'type' in android ? android.type : '';
  if (typeof type === 'string' && type.endsWith('TYPE_NO_CREDENTIAL'))
    return 'No Google account was available. Sign in with your browser to choose an account.';
  if (name === 'NotSupportedError')
    return 'Google sign-in needs Google Play services. You can still use Google in your browser.';
  if (typeof type === 'string' && type.endsWith('TYPE_USER_CANCELED'))
    return 'Google sign-in closed. Try again or use Google in your browser.';
  return 'Google sign-in didn’t finish. Choose “Sign in with your browser” to use Google there.';
}

export function signInMessage(
  answer: { error: string; offline: boolean },
  flow: 'signIn' | 'signUp' | 'code' | 'reset' | 'send' | 'provider',
): string {
  const raw = answer.error;
  if (answer.offline) return raw;
  if (/TooManyFailedAttempts|Too many/i.test(raw)) return 'Too many attempts. Wait a few minutes and try again.';
  if (/at least 8 characters/i.test(raw)) return 'Use at least 8 characters for your password.';
  if (/password is too long/i.test(raw)) return 'Use no more than 256 characters for your password.';
  if (/Email codes are not set up/i.test(raw))
    return 'Email codes are unavailable. Sign in with your browser or try later.';
  if (/could not send/i.test(raw) || flow === 'send')
    return 'We couldn’t send a code. Check the email address and try again in a minute.';
  if (flow === 'signIn') return 'That email and password don’t match. Check both or reset your password.';
  if (flow === 'signUp')
    return /already exists/i.test(raw)
      ? 'An account with that email already exists. Sign in instead.'
      : 'Couldn’t create the account. Check your email address and try again.';
  if (flow === 'code' || flow === 'reset') return 'That code didn’t work. Check it, or ask for a new one.';
  if (/took too long/i.test(raw)) return 'That sign-in timed out. Try again.';
  return 'That sign-in didn’t work. Try again or use your browser.';
}
