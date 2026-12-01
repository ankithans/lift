import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const source = readFileSync(new URL('../../mobile/server.ts', import.meta.url), 'utf8');

test('the stand-in reads the time through Date.now, which /test/time shifts', () => {
  expect(source).toContain('Date.now = () => realNow() + shift;');
  expect(source.match(/new Date\(\s*\)/g) ?? []).toEqual([]);
});
