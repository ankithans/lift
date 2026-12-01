import { describe, expect, test } from 'vitest';
const apiTool = import.meta.glob<string>('../mobile/tools/api.mjs', { query: '?raw', import: 'default', eager: true });
const mobileSources = import.meta.glob<string>(
  ['../mobile/data/*.ts', '../mobile/*.ts', '!../mobile/data/api.gen.ts', '!../mobile/server.ts'],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
);

describe("the native app's backend modules (mobile/tools/api.mjs)", () => {
  test('MODULES lists exactly the modules mobile/ calls', () => {
    const source = Object.values(apiTool)[0];
    const list = /const MODULES = \[([^\]]*)\]/.exec(source)?.[1] ?? '';
    const modules = [...list.matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
    const called = new Set<string>();
    for (const text of Object.values(mobileSources)) {
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
      for (const m of code.matchAll(/(?<![\w./'"])api\.(\w+)\.\w+/g)) called.add(m[1]);
    }
    expect(modules.length).toBeGreaterThan(0);
    expect(modules).toEqual([...called].sort());
  });
});
