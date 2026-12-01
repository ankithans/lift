/// <reference types="vite/client" />
import { expect, test } from 'vitest';
import { COMMANDS, CORE_MODULES } from './tools/registry';

test('the registry holds every module in convex/core/, so no command is left out of MCP by accident', () => {
  const files = Object.keys(import.meta.glob('./core/*.ts')).map((p) => p.slice('./core/'.length, -'.ts'.length));
  expect(Object.keys(CORE_MODULES).sort()).toEqual(files.sort());
  const names = COMMANDS.map((c) => c.name);
  expect(new Set(names).size).toBe(names.length);
});
