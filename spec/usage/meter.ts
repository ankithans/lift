import { AsyncLocalStorage } from 'node:async_hooks';
import { getDocumentSize, type Value } from 'convex/values';
import schema from '../../convex/schema';

type Row = Record<string, Value | undefined> & { _id: string };
type Bound = { field: string; op: 'eq' | 'gt' | 'gte' | 'lt' | 'lte'; value: unknown };
type Read = { table: string | null; id?: string; bounds: Bound[] };
type Write = { table: string; rows: Row[] };
type Call = { read: number; written: number; reads: Read[]; writes: Write[]; clock: boolean };
type Fn = ((...args: unknown[]) => unknown) & Record<string, unknown>;
type Handler = (ctx: Record<string, unknown>, args: unknown) => Promise<unknown>;
type Loader = () => Promise<Record<string, unknown>>;
export type Tally = { calls: number; read: number; written: number };

const running = new AsyncLocalStorage<Call>();
const isRow = (x: unknown): x is Row => typeof x === 'object' && x !== null && '_id' in x;
const sizeOf = (row: Row) =>
  getDocumentSize(Object.fromEntries(Object.entries(row).filter((e): e is [string, Value] => e[1] !== undefined)));

function holds(b: Bound, row: Row) {
  const have = row[b.field];
  if (b.op === 'eq') return have === b.value;
  if (have === undefined || have === null || b.value === undefined)
    return b.op.startsWith('l') === (have === undefined);
  const less = have < (b.value as typeof have);
  const same = have === b.value;
  if (b.op === 'gt') return !less && !same;
  if (b.op === 'gte') return !less;
  return b.op === 'lt' ? less : less || same;
}
const overlaps = (r: Read, w: Write) =>
  r.id !== undefined
    ? w.rows.some((x) => x._id === r.id)
    : r.table === w.table && w.rows.some((x) => r.bounds.every((b) => holds(b, x)));

function boundsOf(range: unknown): Bound[] {
  const bounds: Bound[] = [];
  const q: Record<string, unknown> = {};
  for (const op of ['eq', 'gt', 'gte', 'lt', 'lte'] as const)
    q[op] = (field: string, value: unknown) => {
      bounds.push({ field, op, value });
      return q;
    };
  if (typeof range === 'function') range(q);
  return bounds;
}

function meteredQuery(query: object, call: Call, read: Read): object {
  const count = (x: unknown) => {
    if (isRow(x)) call.read += sizeOf(x);
    return x;
  };
  return new Proxy(query, {
    get(target, key) {
      if (key === Symbol.asyncIterator)
        return async function* () {
          for await (const row of target as AsyncIterable<unknown>) yield count(row);
        };
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        if (key === 'withIndex') read.bounds = boundsOf(args[1]);
        const out: unknown = Reflect.apply(value, target, args);
        if (!(out instanceof Promise)) return meteredQuery(out as object, call, read);
        return out.then((r: unknown) => {
          const page: unknown = isRow(r) || !r ? r : Reflect.get(r, 'page');
          for (const row of Array.isArray(r) ? r : Array.isArray(page) ? page : [r]) count(row);
          return r;
        });
      };
    },
  });
}

function meteredDb(db: object, call: Call) {
  const raw = db as Record<string, (...args: unknown[]) => unknown>;
  const tables = Object.keys(schema.tables);
  const tableOf = (id: string) => tables.find((t) => raw.normalizeId(t, id) !== null) ?? '';
  return new Proxy(db, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      const run = (args: unknown[]): unknown => Reflect.apply(value, target, args);
      if (key === 'query')
        return (table: string) => {
          const read: Read = { table, bounds: [] };
          call.reads.push(read);
          return meteredQuery(run([table]) as object, call, read);
        };
      if (key === 'get')
        return async (...args: unknown[]) => {
          call.reads.push({ table: null, id: String(args.at(-1)), bounds: [] });
          const row = await run(args);
          if (isRow(row)) call.read += sizeOf(row);
          return row;
        };
      if (key === 'insert')
        return async (...args: unknown[]) => {
          const id = await run(args);
          const row = await raw.get(id);
          if (isRow(row)) {
            call.written += sizeOf(row);
            call.writes.push({ table: String(args[0]), rows: [row] });
          }
          return id;
        };
      if (key === 'patch' || key === 'replace' || key === 'delete')
        return async (...args: unknown[]) => {
          const id = String(args.at(key === 'delete' ? -1 : -2));
          const was = await raw.get(id);
          const out = await run(args);
          const now = await raw.get(id);
          const rows = [was, now].filter(isRow);
          call.written += Math.max(0, ...rows.map(sizeOf));
          call.writes.push({ table: tableOf(id), rows });
          return out;
        };
      return value.bind(target);
    },
  });
}

export class Meter {
  readonly tally = new Map<string, Tally>();
  private committed: Write[] = [];
  private last: Call | null = null;
  private live: { name: string; run: () => Promise<unknown>; reads: Read[]; stale: boolean }[] = [];
  private cache = new Map<string, Read[]>();

  modules(glob: Record<string, unknown>) {
    return Object.fromEntries(
      Object.entries(glob).map(([path, load]) => [
        path,
        async () => {
          const file = path.replace(/^.*\/convex\//, '').replace(/\.ts$/, '');
          const mod = await (load as Loader)();
          return Object.fromEntries(Object.entries(mod).map(([name, v]) => [name, this.wrap(`${file}:${name}`, v)]));
        },
      ]),
    );
  }

  add(name: string, by: Partial<Tally>) {
    const t = this.tally.get(name) ?? { calls: 0, read: 0, written: 0 };
    this.tally.set(name, {
      calls: t.calls + (by.calls ?? 0),
      read: t.read + (by.read ?? 0),
      written: t.written + (by.written ?? 0),
    });
  }

  private wrap(name: string, value: unknown): unknown {
    if (typeof value !== 'function') return value;
    const fn = value as Fn;
    if (!(fn.isQuery || fn.isMutation || fn.isAction) || typeof fn._handler !== 'function') return value;
    const handler = fn._handler as Handler;
    const metered: Handler = async (ctx, args) => {
      if (fn.isAction) {
        this.add(name, { calls: 1 });
        return await running.exit(() => handler(ctx, args));
      }
      const outer = running.getStore();
      const call: Call = outer ?? { read: 0, written: 0, reads: [], writes: [], clock: false };
      const out = await running.run(call, () => {
        const frozen = Date;
        globalThis.Date = new Proxy(frozen, {
          get(target, key) {
            if (key === 'now') call.clock = true;
            return Reflect.get(target, key);
          },
          construct(target, args: ConstructorParameters<typeof Date>) {
            if (!args.length) call.clock = true;
            return Reflect.construct(target, args);
          },
        });
        return handler({ ...ctx, db: meteredDb(ctx.db as object, call) }, args);
      });
      if (outer) return out;
      this.add(name, { calls: 1, read: call.read, written: call.written });
      this.last = call;
      this.committed.push(...call.writes);
      return out;
    };
    return new Proxy(fn, { get: (t, key) => (key === '_handler' ? metered : Reflect.get(t, key)) });
  }

  private async answer(name: string, key: string, run: () => Promise<unknown>) {
    const kept = this.cache.get(key);
    if (kept) {
      this.add(name, { calls: 1 });
      return kept;
    }
    await run();
    const reads = this.last?.reads ?? [];
    if (!this.last?.clock) this.cache.set(key, reads);
    return reads;
  }

  async subscribe(name: string, args: unknown, who: string, run: () => Promise<unknown>) {
    const key = `${who}|${name}|${JSON.stringify(args)}`;
    const again = () => this.answer(name, key, run);
    const sub = { name, run: again, reads: await again(), stale: false };
    this.live.push(sub);
    return () => {
      this.live = this.live.filter((s) => s !== sub);
    };
  }

  async settle() {
    while (this.committed.length) {
      const writes = this.committed;
      this.committed = [];
      for (const [key, reads] of this.cache)
        if (reads.some((r) => writes.some((w) => overlaps(r, w)))) this.cache.delete(key);
      for (const sub of this.live)
        if (sub.reads.some((r) => writes.some((w) => overlaps(r, w)))) sub.reads = (await sub.run()) as Read[];
    }
  }
}
