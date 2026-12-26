/// <reference types="vite/client" />
import { expect, test } from 'vitest';
import schema from './schema';

const sources = import.meta.glob<string>(['./**/*.ts', '!./**/*.{test,fixture}.ts', '!./_generated/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

function indexesRead(source: string) {
  const read = new Set<string>();
  const named = Object.keys(schema.tables).filter((t) => source.includes(`'${t}'`));
  let tables: string[] = [];
  for (const [, literal, variable, index] of source.matchAll(
    /\bquery\(\s*(?:'(\w+)'|([a-z]\w*))\s*\)|\.withIndex\(\s*'(\w+)'/g,
  )) {
    if (index) for (const table of tables) read.add(`${table}.${index}`);
    else tables = variable ? named : [literal];
  }
  return read;
}

test('every index Lift declares, search indexes aside, is read by a query, since each one is stored and written with every row', () => {
  const read = new Set(Object.values(sources).flatMap((s) => [...indexesRead(s)]));
  const unread = Object.entries(schema.tables)
    .filter(([table]) => !table.startsWith('auth') && table !== 'users')
    .flatMap(([table, def]) => def[' indexes']().map((i) => `${table}.${i.indexDescriptor}`))
    .filter((index) => !read.has(index));
  expect(unread).toEqual([]);
});
