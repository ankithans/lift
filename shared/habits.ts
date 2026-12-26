export function afterTick(day: { due: number; done: number; streak: number }, ticked: boolean) {
  const done = day.done + (ticked ? 1 : -1);
  const before = day.due > 0 && day.done === day.due;
  const allDone = day.due > 0 && done === day.due;
  const status: 'done' | 'partial' | 'empty' = allDone ? 'done' : done > 0 ? 'partial' : 'empty';
  return { done, allDone, status, streak: day.streak + Number(allDone) - Number(before) };
}
