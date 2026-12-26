import { expect, test } from 'vitest';
import { Route } from '../../src/routes/__root';

test('no page waits for a stylesheet from another site before it draws', async () => {
  const head = await Route.options.head?.({} as never);
  const sheets = (head?.links ?? []).filter((link) => link?.rel === 'stylesheet').map((link) => String(link?.href));
  expect(sheets.length).toBeGreaterThan(0);
  expect(sheets.filter((href) => /^(https?:)?\/\//.test(href))).toEqual([]);
});
