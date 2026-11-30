import { describe, expect, test } from 'vitest';
import { CALENDAR_TRIGGERS } from '../convex/calendar/trigger';
import type { AnyCommand } from '../convex/lib/commands';
import { TOOLS } from '../convex/tools/registry';

const coreModules = import.meta.glob<Record<string, unknown>>('../convex/core/*.ts', { eager: true });
const isCommand = (x: unknown): x is AnyCommand => {
  const c = x as Partial<AnyCommand> | null;
  return (
    !!c &&
    typeof c === 'object' &&
    typeof c.name === 'string' &&
    typeof c.run === 'function' &&
    ['query', 'mutation', 'action'].includes(c.kind ?? '')
  );
};
const COMMANDS = Object.values(coreModules).flatMap((m) => Object.values(m).filter(isCommand));
const APP_ONLY = new Set(['ensure_profile']);

describe('the MCP tool registry (convex/tools/registry.ts)', () => {
  test('every tool is a command defined in convex/core, under a unique snake_case name', () => {
    for (const tool of TOOLS) expect(COMMANDS).toContain(tool);
    const names = TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/);
  });

  test('every command is a tool, unless it only makes sense inside the app', () => {
    const missing = COMMANDS.filter((c) => !TOOLS.includes(c)).map((c) => c.name);
    expect(missing.sort()).toEqual([...APP_ONLY].sort());
  });
});

describe('calendar triggers (convex/calendar/trigger.ts)', () => {
  test('every trigger names a mutation command', () => {
    const mutations = new Set(COMMANDS.filter((c) => c.kind === 'mutation').map((c) => c.name));
    for (const name of CALENDAR_TRIGGERS) expect(mutations, name).toContain(name);
  });
});

const apiTool = import.meta.glob<string>('../mobile/tools/api.mjs', { query: '?raw', import: 'default', eager: true });
const mobileSources = import.meta.glob<string>(
  ['../mobile/data/*.ts', '../mobile/*.ts', '!../mobile/data/api.gen.ts'],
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
