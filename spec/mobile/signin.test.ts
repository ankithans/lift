import { expect, test } from 'vitest';
import { credentialMessage, signInMessage } from '../../mobile/data/signin-errors.ts';

const networkError = (reason: string) => ({
  name: 'NetworkError',
  android: { type: `android.credentials.GetCredentialException.TYPE_${reason}` },
});

test('an empty Google account list and a dismissed sheet give distinct recovery instructions', () => {
  expect(credentialMessage('google', networkError('NO_CREDENTIAL'))).toMatch(/No Google account.*browser/);
  expect(credentialMessage('google', networkError('USER_CANCELED'))).toMatch(/closed.*browser/);
  expect(credentialMessage('google', { name: 'NotSupportedError' })).toMatch(/Play services.*browser/);
  expect(credentialMessage('apple', { name: 'NetworkError' })).toBe('');
});

test('unexpected provider errors offer a fallback without revealing credential details', () => {
  const error = new Error('private credential detail');
  expect(credentialMessage('google', error)).toContain('Sign in with your browser');
  expect(credentialMessage('google', error)).not.toContain(error.message);
  expect(credentialMessage('google', null)).toContain('browser');
});

test('sign-in failures keep server details private and distinguish sending from checking a code', () => {
  const failure = { error: 'server error: internal detail', offline: false };
  expect(signInMessage(failure, 'send')).toContain('couldn’t send a code');
  expect(signInMessage(failure, 'reset')).toContain('That code didn’t work');
  expect(signInMessage({ ...failure, error: 'Email codes are not set up. Private detail' }, 'send')).not.toContain(
    'Private detail',
  );
  expect(signInMessage({ ...failure, error: 'InvalidAccountId' }, 'signIn')).toBe(signInMessage(failure, 'signIn'));
});
