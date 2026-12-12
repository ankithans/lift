import type { Sources } from '../app.contract.d.ts';
import { api, read, write, mutate, act, explain, isBake } from './core.ts';

const providers = [
  { provider: 'fold', name: 'Fold', detail: 'Bank balances' },
  { provider: 'groww', name: 'Groww', detail: 'Stock holdings' },
  { provider: 'kite', name: 'Zerodha Kite', detail: 'Stocks and mutual funds' },
] as const;

function args(provider: string) {
  if (provider === 'fold' || provider === 'groww' || provider === 'kite') return { provider } as const;
  throw new RangeError('Choose a provider.');
}

export const sources: Pick<
  Sources,
  'moneyLinks' | 'moneyConnect' | 'moneySnapshot' | 'moneyConfirmProvider' | 'moneyDisconnect'
> = {
  moneyLinks: ([rev]) =>
    read(rev, api.moneyLinks.status, {}, (states) => {
      const [fold, groww, kite] = providers.map((p) => {
        const link = states.find((s) => s.provider === p.provider);
        return {
          ...p,
          connected: link?.connected ?? false,
          waiting: link?.pending ?? false,
          confirming: link?.confirming ?? false,
          expired: link?.expired ?? false,
        };
      });
      return { fold, groww, kite };
    }),
  moneyConnect: async ([provider]) => {
    try {
      return { ...(await act(api.moneyLinks.connect, args(provider))), error: '' };
    } catch (e) {
      if (isBake(e)) throw e;
      return { url: '', error: explain(e).message };
    }
  },
  moneyConfirmProvider: async ([provider, code]) => {
    try {
      return await mutate(api.moneyLinks.confirm, { ...args(provider), code });
    } catch (e) {
      if (isBake(e)) throw e;
      return { ok: false, error: explain(e).message };
    }
  },
  moneySnapshot: async ([provider]) => {
    try {
      const { rows, error } = await act(api.moneyLinks.snapshot, args(provider));
      const counts = new Map<string, number>();
      return {
        error,
        rows: rows.map((row) => {
          const nth = (counts.get(row.label) ?? 0) + 1;
          counts.set(row.label, nth);
          return { ...row, id: row.label + '-' + nth };
        }),
      };
    } catch (e) {
      if (isBake(e)) throw e;
      return { rows: [], error: explain(e).message };
    }
  },
  moneyDisconnect: ([provider]) => write(api.moneyLinks.disconnect, args(provider)),
};
