/// <reference types="vite/client" />
import { expect, test } from 'vitest';
import schema from './schema';

const sources = import.meta.glob<string>(['./**/*.ts', '!./**/*.test.ts', '!./_generated/**'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

function indexesRead(source: string) {
  const read = new Set<string>();
  let table = '';
  for (const [, literal, variable, index] of source.matchAll(
    /\bquery\(\s*(?:'(\w+)'|([a-z]\w*))\s*\)|\.with(?:Search)?Index\(\s*'(\w+)'/g,
  )) {
    if (index) read.add(`${table}.${index}`);
    else table = variable ? 'any' : literal;
  }
  return read;
}

test('every index Lift declares is read by a query, since each one is stored and written with every row', () => {
  const read = new Set(Object.values(sources).flatMap((s) => [...indexesRead(s)]));
  const unread = Object.entries(schema.tables)
    .filter(([table]) => !table.startsWith('auth') && table !== 'users')
    .flatMap(([table, def]) => def[' indexes']().map((i) => ({ table, index: i.indexDescriptor })))
    .filter(({ table, index }) => !read.has(`${table}.${index}`) && !read.has(`any.${index}`))
    .map(({ table, index }) => `${table}.${index}`);
  expect(unread).toEqual([]);
});
