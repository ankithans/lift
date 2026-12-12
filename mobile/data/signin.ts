import type { Result, Sources, Store } from '../app.contract.d.ts';
import { credentials } from '@exact/passkeys';
import { api, authSignIn, isBake, mutate, type SignInAnswer } from './core.ts';
import { begin, signedInGeneration } from './account.ts';
import { credentialMessage, signInMessage } from './signin-errors.ts';

export const APPLE_SERVICES_ID = 'com.ankithans.lift.web';
export const GOOGLE_WEB_CLIENT = '27656444172-i0bglu2371nq85nbjregup23vb9e3vso.apps.googleusercontent.com';

type Reply = Result<'signinEmail'>;
const reply = (signedIn: boolean, codeSent: boolean, error = ''): Reply => ({ signedIn, codeSent, error });
const clean = (email: string) => email.trim().toLowerCase();
const validEmail = (email: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);

async function opened(store: Store, answer: SignInAnswer, asked: number): Promise<boolean> {
  if (asked !== signedInGeneration() || !begin(store, answer.tokens)) return false;
  try {
    await mutate(api.profile.ensure, {});
  } catch (e) {
    if (isBake(e)) throw e;
  }
  return asked === signedInGeneration();
}

let ready: string | null = null;

type IdentityToken = {
  authorization?: { id_token?: string; code?: string };
  user?: { name?: { firstName?: string; lastName?: string } };
};
const isIdentityToken = (t: unknown): t is IdentityToken => typeof t === 'object' && t !== null;

export const sources: Pick<
  Sources,
  'signinEmail' | 'signinCreate' | 'signinCode' | 'signinReset' | 'signinNewPassword' | 'signinPrepare' | 'signinWith'
> = {
  signinEmail: async ([email, password], store) => {
    if (!validEmail(clean(email))) return reply(false, false, 'Enter your email address.');
    if (!password) return reply(false, false, 'Enter your password.');
    const asked = signedInGeneration();
    const answer = await authSignIn('password', { flow: 'signIn', email: clean(email), password });
    if (answer.error) return reply(false, false, signInMessage(answer, 'signIn'));
    if (!answer.tokens) return reply(false, true);
    return reply(await opened(store, answer, asked), false);
  },

  signinCreate: async ([email, password, name], store) => {
    if (!validEmail(clean(email))) return reply(false, false, 'Enter a valid email address.');
    if (password.length < 8) return reply(false, false, 'Use at least 8 characters for the password.');
    const params: Record<string, string> = { flow: 'signUp', email: clean(email), password };
    if (name.trim()) params.name = name.trim().slice(0, 60);
    const asked = signedInGeneration();
    const answer = await authSignIn('password', params);
    if (answer.error) return reply(false, false, signInMessage(answer, 'signUp'));
    if (answer.tokens) return reply(await opened(store, answer, asked), false);
    return reply(false, true);
  },

  signinCode: async ([email, code], store) => {
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) return reply(false, false, 'Enter the 6-digit code from the email.');
    const asked = signedInGeneration();
    const answer = await authSignIn('password', { flow: 'email-verification', email: clean(email), code: digits });
    if (answer.error || !answer.tokens) return reply(false, false, signInMessage(answer, 'code'));
    return reply(await opened(store, answer, asked), false);
  },

  signinReset: async ([email]) => {
    if (!validEmail(clean(email))) return reply(false, false, 'Enter your email address.');
    const answer = await authSignIn('password', { flow: 'reset', email: clean(email) });
    if (answer.error && !/InvalidAccountId/.test(answer.error))
      return reply(false, false, signInMessage(answer, 'send'));
    return reply(false, true);
  },

  signinNewPassword: async ([email, code, password], store) => {
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) return reply(false, false, 'Enter the 6-digit code from the email.');
    if (password.length < 8) return reply(false, false, 'Use at least 8 characters for the new password.');
    const asked = signedInGeneration();
    const answer = await authSignIn('password', {
      flow: 'reset-verification',
      email: clean(email),
      code: digits,
      newPassword: password,
    });
    if (answer.error || !answer.tokens) return reply(false, false, signInMessage(answer, 'reset'));
    return reply(await opened(store, answer, asked), false);
  },

  signinPrepare: async () => {
    try {
      ready = await mutate(api.signin.nonce, {});
      return { ok: true, error: '' };
    } catch (e) {
      if (isBake(e)) throw e;
      ready = null;
      return { ok: false, error: 'Can’t reach Lift. Check your connection and try again.' };
    }
  },

  signinWith: async ([provider], store) => {
    const nonce = ready;
    if (!nonce) return reply(false, false, 'Lift is getting ready. Try again in a moment.');
    ready = null;
    const asked = signedInGeneration();
    const apple = provider === 'apple';
    let credential;
    try {
      credential = await credentials.get({
        identity: {
          mode: 'active',
          providers: [
            apple
              ? { configURL: 'https://appleid.apple.com', clientId: APPLE_SERVICES_ID, params: { nonce } }
              : {
                  configURL: 'https://accounts.google.com/gsi/fedcm.json',
                  clientId: GOOGLE_WEB_CLIENT,
                  params: { nonce },
                },
          ],
        },
      });
    } catch (e) {
      if (isBake(e)) throw e;
      return reply(false, false, credentialMessage(provider, e));
    }
    const token: unknown = credential && 'token' in credential ? credential.token : null;
    const params: Record<string, string> = { nonce };
    if (typeof token === 'string') params.token = token;
    else if (isIdentityToken(token)) {
      params.token = token.authorization?.id_token ?? '';
      if (token.authorization?.code) params.code = token.authorization.code;
      const name = [token.user?.name?.firstName, token.user?.name?.lastName].filter(Boolean).join(' ');
      if (name) params.name = name;
    }
    if (asked !== signedInGeneration()) return reply(false, false);
    if (!params.token) return reply(false, false, credentialMessage(provider, null));
    const answer = await authSignIn(apple ? 'apple' : 'google-id', params);
    if (answer.error || !answer.tokens) {
      const message = signInMessage(answer, 'provider');
      return reply(false, false, apple || answer.offline ? message : credentialMessage(provider, null));
    }
    return reply(await opened(store, answer, asked), false);
  },
};
