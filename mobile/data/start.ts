import type { FunctionArgs } from 'convex/server';
import { api, explain, isBake, LiftError, mutate, ok, refusal, type Reply } from './core.ts';

const GIVE_UP_MS = 8000;
const NO_ANSWER = 'Lift isn’t answering. Check your connection and try again.';
const notStarted = (why: string) => refusal(`The workout hasn’t started. ${why}`);

export async function startWorkout(args: FunctionArgs<typeof api.workouts.start>): Promise<Reply> {
  let gaveUp = false;
  const stillWanted = () => {
    if (gaveUp) throw new LiftError('offline', NO_ANSWER);
  };
  const deadline = new Promise<Reply>((answer) => {
    setTimeout(() => {
      gaveUp = true;
      answer(notStarted(NO_ANSWER));
    }, GIVE_UP_MS);
  });
  const start = async (): Promise<Reply> => {
    try {
      await mutate(api.workouts.start, args, stillWanted);
      return ok;
    } catch (e) {
      if (isBake(e)) throw e;
      return notStarted(explain(e).message);
    }
  };
  return await Promise.race([start(), deadline]);
}
