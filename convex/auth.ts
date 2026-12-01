import Google from '@auth/core/providers/google';
import { ConvexCredentials } from '@convex-dev/auth/providers/ConvexCredentials';
import { Password } from '@convex-dev/auth/providers/Password';
import { convexAuth } from '@convex-dev/auth/server';
import { internal } from './_generated/api';

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Google,
    Password({
      profile(params) {
        const name = typeof params.name === 'string' && params.name.trim() ? params.name.trim() : undefined;
        return { email: String(params.email).trim().toLowerCase(), ...(name ? { name } : {}) };
      },
    }),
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
  ],
});
