export function sameFields(stored: Record<string, unknown>, next: Record<string, unknown>) {
  const canon = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(canon)
      : x && typeof x === 'object'
        ? Object.fromEntries(
            Object.entries(x as Record<string, unknown>)
              .filter(([k, val]) => val !== undefined && k !== '_id' && k !== '_creationTime')
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, val]) => [k, canon(val)]),
          )
        : x;
  return JSON.stringify(canon(stored)) === JSON.stringify(canon(next));
}
