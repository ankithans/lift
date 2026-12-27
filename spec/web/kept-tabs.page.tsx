import { ConvexProvider, type ConvexReactClient } from 'convex/react';
import { makeFunctionReference, type FunctionReference } from 'convex/server';
import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { KeptQueriesProvider, useKeptQuery } from '../../src/lib/kept';

const day = makeFunctionReference<'query', { date: string }, { text: string }>('planner:day');
const live = new Map<string, { changed: Set<() => void>; answer?: { text: string } }>();
const leftBehind = new Map<string, { text: string }>();
const failed = new Set<string>();
const asked: string[] = [];
let state = { person: 'Ann', tab: 'today', date: 'Monday' };

let connected = true;
const followers = new Set<(state: { isWebSocketConnected: boolean }) => void>();
const connect = (now: boolean) => {
  connected = now;
  followers.forEach((follow) => follow({ isWebSocketConnected: now }));
};

const client = {
  connectionState: () => ({ isWebSocketConnected: connected }),
  subscribeToConnectionState(follow: (state: { isWebSocketConnected: boolean }) => void) {
    followers.add(follow);
    return () => followers.delete(follow);
  },
  watchQuery: (_: FunctionReference<'query'>, { date }: { date: string }) => ({
    localQueryResult() {
      if (failed.has(date)) throw new Error(`${date} failed`);
      return live.get(date)?.answer ?? leftBehind.get(date);
    },
    onUpdate(changed: () => void) {
      const query = live.get(date) ?? { changed: new Set() };
      if (!live.has(date)) asked.push(date);
      live.set(date, query);
      query.changed.add(changed);
      return () => {
        query.changed.delete(changed);
        if (query.changed.size > 0) return;
        if (!connected && query.answer) leftBehind.set(date, query.answer);
        live.delete(date);
      };
    },
  }),
};

function Today({ date }: { date: string }) {
  return <p>{useKeptQuery(day, { date })?.text ?? 'waiting'}</p>;
}

function App() {
  const [{ person, tab, date }, set] = useState(state);
  Object.assign(window, {
    show(change: Partial<typeof state>) {
      state = { ...state, ...change };
      flushSync(() => set(state));
      return document.body.innerText.trim();
    },
    fail() {
      for (const [asks, query] of [...live]) {
        failed.add(asks);
        flushSync(() => [...query.changed].forEach((changed) => changed()));
      }
      return document.body.innerText.trim();
    },
    answer() {
      leftBehind.clear();
      for (const [asks, query] of live) {
        failed.delete(asks);
        query.answer = { text: `${state.person} on ${asks}` };
        flushSync(() => query.changed.forEach((changed) => changed()));
      }
      return document.body.innerText.trim();
    },
    connect(change: { online?: boolean }) {
      flushSync(() => connect(change.online === true));
      return document.body.innerText.trim();
    },
    server: () => ({ asked: asked.length, live: [...live.keys()] }),
  });
  return (
    <ConvexProvider client={client as unknown as ConvexReactClient}>
      <KeptQueriesProvider key={person}>
        {tab === 'today' ? <Today date={date} /> : <p>another tab</p>}
      </KeptQueriesProvider>
    </ConvexProvider>
  );
}

const box = document.getElementById('root');
if (box) flushSync(() => createRoot(box).render(<App />));
