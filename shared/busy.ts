type Slot = { start: number; end: number };

/** Other calendar events, minus exact copies of a Lift block (e.g. the routine you used to add by hand). */
export const withoutCopies = <B extends Slot>(busy: B[], blocks: (Slot & { status: string })[]): B[] =>
  busy.filter((x) => !blocks.some((b) => b.status !== 'skipped' && b.start === x.start && b.end === x.end));
