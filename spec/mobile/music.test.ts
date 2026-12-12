import { getFunctionName, type FunctionReference } from 'convex/server';
import { beforeEach, expect, test, vi } from 'vitest';
import type { Storage, Store } from '../../mobile/app.contract.d.ts';
import { forgetMusic, sources } from '../../mobile/data/music.ts';

const action = vi.hoisted(() => vi.fn<(name: string, args: object) => Promise<unknown>>());
vi.mock('../../mobile/data/core.ts', async (load) => ({
  ...(await load<typeof import('../../mobile/data/core.ts')>()),
  act: (ref: FunctionReference<'action'>, args: object) => action(getFunctionName(ref), args),
  mutate: async () => null,
}));

const store = {} as Store;
const storage = {} as Storage;
const speaker = { id: 'speaker', name: 'Kitchen', type: 'Speaker', active: true, restricted: false };
const track = { id: '1', title: 'Private song', subtitle: '', url: '', kind: 'track' };
const play = (chosen: string) => sources.musicAct(['play', [], '', 'ios', chosen, speaker.id], store, storage);
const browse = () => sources.musicBrowse(['spotify', 'liked', '', 2, 0], store, storage);

beforeEach(() => {
  forgetMusic();
  action.mockReset();
});

test('a missing or restricted device choice never plays on a different speaker', async () => {
  action.mockResolvedValue([speaker, { ...speaker, id: 'phone', restricted: true }]);
  for (const id of ['gone', 'phone']) {
    expect(await play(id)).toMatchObject({ ok: false, noDevice: true });
  }
  expect(action.mock.calls.map(([name]) => name)).toEqual(['spotify:devices', 'spotify:devices']);
});

test('sign-out during Spotify discovery stops the pending command', async () => {
  action.mockResolvedValue([speaker]);
  const result = play(speaker.id);
  forgetMusic();
  expect(await result).toMatchObject({ ok: false, deviceId: '' });
  expect(action).toHaveBeenCalledTimes(1);
});

test('disconnect discards an outstanding favourites page and its cursor', async () => {
  let finish = (_: object) => {};
  const page = new Promise<object>((resolve) => {
    finish = resolve;
  });
  action.mockResolvedValueOnce(page).mockResolvedValue({ items: [track] });
  const pending = browse();
  await sources.musicDisconnect(['spotify'], store, storage);
  finish({ items: [track], next: 'private-cursor' });
  expect(await pending).toMatchObject({ items: [], next: false });
  expect(action).toHaveBeenCalledTimes(1);
});

test('a failed second page keeps the first page visible for retry', async () => {
  action.mockResolvedValueOnce({ items: [track], next: 'second' }).mockRejectedValueOnce(new Error('private detail'));
  const page = await browse();
  expect(page.items).toMatchObject([track]);
  expect(page.error).toMatch(/try again/i);
  expect(page.error).not.toContain('private detail');
});

test('sign-out drops late playback details and the link to approve a connection', async () => {
  action
    .mockResolvedValueOnce({ device: 'Kitchen', deviceId: 'speaker', item: track })
    .mockResolvedValueOnce({ url: 'private' });
  const playback = sources.musicPlayback([1], store, storage);
  const approval = sources.musicConnect(['youtube'], store, storage);
  forgetMusic();
  expect(await playback).toMatchObject({ ok: false, device: '', has: false });
  expect(await approval).toMatchObject({ ok: false, url: '' });
});

test('a newly chosen available speaker overrides the automatic phone preference', async () => {
  const phone = { ...speaker, id: 'phone', name: 'iPhone', type: 'Smartphone' };
  action.mockResolvedValueOnce([phone, speaker]).mockResolvedValueOnce(null);
  expect(await play(speaker.id)).toMatchObject({ ok: true, deviceId: speaker.id });
  expect(action).toHaveBeenLastCalledWith('spotify:control', { command: 'play', deviceId: speaker.id });
});

test('pause without active playback never targets an arbitrary speaker', async () => {
  action.mockResolvedValueOnce({ playing: false }).mockResolvedValueOnce([speaker]);
  const result = await sources.musicAct(['pause', [], '', 'ios', '', ''], store, storage);
  expect(result).toMatchObject({ ok: false, noDevice: true });
  expect(action).toHaveBeenCalledTimes(1);
});

test('disconnecting one provider clears only its cached pages', async () => {
  const youtube = () => sources.musicBrowse(['youtube', 'liked', '', 2, 0], store, storage);
  const one = { items: [], next: 'second' };
  const two = { items: [track] };
  action.mockResolvedValueOnce(one).mockResolvedValueOnce(two).mockResolvedValueOnce(one).mockResolvedValueOnce(two);
  await browse();
  await youtube();
  await sources.musicDisconnect(['spotify'], store, storage);
  action.mockResolvedValueOnce(one).mockResolvedValueOnce(one).mockResolvedValueOnce({ items: [] });
  expect((await youtube()).items).toMatchObject([track]);
  expect((await browse()).items).toEqual([]);
  expect(action).toHaveBeenCalledTimes(7);
});
