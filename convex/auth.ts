import Google from '@auth/core/providers/google';
import { ConvexCredentials } from '@convex-dev/auth/providers/ConvexCredentials';
import { Password } from '@convex-dev/auth/providers/Password';
import { convexAuth } from '@convex-dev/auth/server';
import { ConvexError } from 'convex/values';
import { internal } from './_generated/api';
import { emailCodesOn, resetEmail, verifyEmail } from './accounts/email';
import { signInWithIdToken } from './signin';

const APP_SCHEMES = ['com.ankithans.lift:/', 'lift://'];

type Authorize = (params: Record<string, unknown>, ctx: unknown) => Promise<unknown>;
// Vendor: Convex Auth's Password keeps `authorize` in `options` and sends codes to params.email as given.
function normalizingEmail<P extends object>(provider: P): P {
  const options = (provider as { options?: { authorize?: Authorize } }).options;
  const inner = options?.authorize;
  if (!options || !inner) return provider;
  options.authorize = (params, ctx) =>
    inner(typeof params.email === 'string' ? { ...params, email: params.email.trim().toLowerCase() } : params, ctx);
  return provider;
}

// Vendor: Password registers its code providers from `extraProviders` once, when it is built, so both are kept there.
const registered = { extraProviders: [resetEmail, verifyEmail] };

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Google,
    normalizingEmail(
      Password({
        // Vendor: Password reads `verify` on each sign-in, so codes start the moment AUTH_RESEND_KEY is set; until
        // then sign-up and sign-in work as before, and no older account is asked for a code it can't receive.
        get verify() {
          return emailCodesOn() ? verifyEmail : undefined;
        },
        ...registered,
        reset: resetEmail,
        validatePasswordRequirements(password) {
          if (password.length < 8) throw new ConvexError('Use at least 8 characters for the password.');
          if (password.length > 256) throw new ConvexError('That password is too long.');
        },
        profile(params) {
          const name = typeof params.name === 'string' && params.name.trim() ? params.name.trim() : undefined;
          return { email: String(params.email).trim().toLowerCase(), ...(name ? { name } : {}) };
        },
      }),
    ),
    // The native app (mobile/): a pairing the person approved on the web, redeemed once
    // (convex/pairing.ts). It opens an ordinary session, as a browser's sign-in does.
    ConvexCredentials({
      id: 'device',
      authorize: async (params, ctx) => {
        const secret = typeof params.secret === 'string' ? params.secret : '';
        const redeemed = await ctx.runMutation(internal.pairing.redeem, { secret });
        return redeemed ? { userId: redeemed.userId } : null;
      },
    }),
    ConvexCredentials({ id: 'apple', authorize: (params, ctx) => signInWithIdToken(ctx, 'apple', params) }),
    ConvexCredentials({ id: 'google-id', authorize: (params, ctx) => signInWithIdToken(ctx, 'google', params) }),
  ],
  callbacks: {
    async redirect({ redirectTo }) {
      const site = (process.env.SITE_URL ?? '').replace(/\/$/, '');
      if (redirectTo.startsWith('/') || redirectTo.startsWith('?')) return `${site}${redirectTo}`;
      if (site && (redirectTo === site || redirectTo.startsWith(`${site}/`) || redirectTo.startsWith(`${site}?`)))
        return redirectTo;
      if (APP_SCHEMES.some((scheme) => redirectTo.startsWith(scheme))) return redirectTo;
      throw new ConvexError('That sign-in cannot return there.');
    },
  },
});
