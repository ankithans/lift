import type { FunctionArgs } from 'convex/server';
import { api, explain, isBake, LiftError, mutate, ok, refusal, type Reply } from './core.ts';

export const GIVE_UP_MS = 8000;
const NO_ANSWER = 'Lift isn’t answering. Check your connection and try again.';
const UNCONFIRMED = 'Lift didn’t answer in time, so the workout may have started. Tapping Start again is safe.';
const notStarted = (why: string) => refusal(`The workout hasn’t started. ${why}`);
const neverLeft = (why: LiftError) => why.code !== 'offline' || why.message.startsWith('Can’t reach Lift');

export async function startWorkout(args: FunctionArgs<typeof api.workouts.start>): Promise<Reply> {
  let gaveUp = false;
  let sent = false;
  const stillWanted = () => {
    if (gaveUp) throw new LiftError('offline', NO_ANSWER);
    sent = true;
  };
  const deadline = new Promise<Reply>((answer) => {
    setTimeout(() => {
      gaveUp = true;
      answer(sent ? refusal(UNCONFIRMED) : notStarted(NO_ANSWER));
    }, GIVE_UP_MS);
  });
  const start = async (): Promise<Reply> => {
    try {
      await mutate(api.workouts.start, args, stillWanted);
      return ok;
    } catch (e) {
      if (isBake(e)) throw e;
      const why = explain(e);
      return sent && !neverLeft(why) ? refusal(UNCONFIRMED) : notStarted(why.message);
    }
  };
  return await Promise.race([start(), deadline]);
}
