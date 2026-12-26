/**
 * The command layer.
 *
 * Every capability of Lift is a `Command`: a named, described, validated verb
 * that runs for a user. The same command object is exposed
 *   - to the app UI as a Convex query/mutation (auth via Convex Auth session), and
 *   - to AI agents as an MCP tool (auth via personal access token).
 *
 * Adding a feature = defining one command. Agents get it for free.
 */
import type { RegisteredAction, RegisteredMutation, RegisteredQuery } from 'convex/server';
import {
  type GenericValidator,
  type Infer,
  type ObjectType,
  type PropertyValidators,
  type Validator,
} from 'convex/values';
import type { Id } from '../_generated/dataModel';
import { action, mutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from '../_generated/server';
import type { Access } from './access';
import { requireUser } from './auth';
import { fail } from './util';
import { requestCalendarSync, type SyncScope } from '../calendar/trigger';
import { addMark, UNMARKED } from './marks';
import { readClause, type Look } from './sentence';
import { NOT_UNDOABLE, Recorder, storeChanges, tableOf, undoBlocker } from './undo';

export type Actor = 'user' | 'agent' | 'import' | 'system';
export type Caller = { userId: Id<'users'>; actor: Actor; actorName?: string };

/** What a command's `returns` may be: any validator of a value that is always there. */
export type Returns = Validator<unknown, 'required', string>;

type Base<A extends PropertyValidators, V extends Returns> = {
  name: string;
  description: string;
  args: A;
  returns: V;
  access: Access;
};

// Method syntax keeps `run` bivariant so commands fit the `AnyCommand` registry type.
export type QueryCommand<A extends PropertyValidators, V extends Returns> = Base<A, V> & {
  kind: 'query';
  run(ctx: QueryCtx, caller: Caller, args: ObjectType<A>): Promise<Infer<V>>;
  summarize?(args: ObjectType<A>, result: Infer<V>): string;
};

export type MutationCommand<A extends PropertyValidators, V extends Returns> = Base<A, V> & {
  kind: 'mutation';
  /** Write an activity row for user-initiated calls too (agents are always audited). */
  audit?: boolean;
  syncsCalendar?: true;
  calendarScope?(args: ObjectType<A>): SyncScope;
  irreversible?: string;
  run(ctx: MutationCtx, caller: Caller, args: ObjectType<A>): Promise<Infer<V>>;
  summarize?(args: ObjectType<A>, result: Infer<V>, look: Look): string | Promise<string>;
  touches?(args: ObjectType<A>, result: Infer<V>): string[];
};

/** A command that talks to the outside world (Spotify, YouTube, WHOOP OAuth); MCP audits every call. */
export type ActionCommand<A extends PropertyValidators, V extends Returns> = Base<A, V> & {
  kind: 'action';
  /** Reads only (no side effects outside a cache). */
  readOnly?: boolean;
  irreversible?: string;
  run(ctx: ActionCtx, caller: Caller, args: ObjectType<A>): Promise<Infer<V>>;
  summarize?(args: ObjectType<A>, result: Infer<V>): string;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyCommand = QueryCommand<any, any> | MutationCommand<any, any> | ActionCommand<any, any>;

export function defineQuery<A extends PropertyValidators, V extends Returns>(
  access: Access,
  spec: Omit<QueryCommand<A, V>, 'kind' | 'access'>,
): QueryCommand<A, V> {
  return { kind: 'query', access, ...spec };
}

export function defineMutation<A extends PropertyValidators, V extends Returns>(
  access: Access,
  spec: Omit<MutationCommand<A, V>, 'kind' | 'access'>,
): MutationCommand<A, V> {
  return { kind: 'mutation', access, ...spec };
}

export function defineAction<A extends PropertyValidators, V extends Returns>(
  access: Access,
  spec: Omit<ActionCommand<A, V>, 'kind' | 'access'>,
): ActionCommand<A, V> {
  return { kind: 'action', access, ...spec };
}

export function userQuery<A extends PropertyValidators, V extends Returns>(
  cmd: QueryCommand<A, V>,
): RegisteredQuery<'public', ObjectType<A>, Promise<Infer<V>>> {
  const args: PropertyValidators = cmd.args;
  const returns: GenericValidator = cmd.returns;
  return query({
    args,
    returns,
    handler: async (ctx, a: ObjectType<A>) => {
      const userId = await requireUser(ctx);
      return await cmd.run(ctx, { userId, actor: 'user' }, a);
    },
  });
}

export function userMutation<A extends PropertyValidators, V extends Returns>(
  cmd: MutationCommand<A, V>,
): RegisteredMutation<'public', ObjectType<A>, Promise<Infer<V>>> {
  const args: PropertyValidators = cmd.args;
  const returns: GenericValidator = cmd.returns;
  return mutation({
    args,
    returns,
    handler: async (ctx, a: ObjectType<A>) => {
      const userId = await requireUser(ctx);
      return await runMutationCommand(ctx, cmd, { userId, actor: 'user' }, a);
    },
  });
}

export function userAction<A extends PropertyValidators, V extends Returns>(
  cmd: ActionCommand<A, V>,
): RegisteredAction<'public', ObjectType<A>, Promise<Infer<V>>> {
  const args: PropertyValidators = cmd.args;
  const returns: GenericValidator = cmd.returns;
  return action({
    args,
    returns,
    handler: async (ctx, a: ObjectType<A>) => {
      const userId = await requireUser(ctx);
      return await cmd.run(ctx, { userId, actor: 'user' }, a);
    },
  });
}

async function followOnCalendar<A extends PropertyValidators, V extends Returns>(
  ctx: MutationCtx,
  cmd: MutationCommand<A, V>,
  caller: Caller,
  args: ObjectType<A>,
) {
  if (!cmd.syncsCalendar) return;
  await requestCalendarSync(ctx, caller.userId, 1500, cmd.calendarScope?.(args));
}

export async function runMutationCommand<A extends PropertyValidators, V extends Returns>(
  ctx: MutationCtx,
  cmd: MutationCommand<A, V>,
  caller: Caller,
  args: ObjectType<A>,
): Promise<Infer<V>> {
  if (caller.actor === 'user' && !cmd.audit) {
    const result = await cmd.run(ctx, caller, args);
    await followOnCalendar(ctx, cmd, caller, args);
    return result;
  }
  refuseForeignIds(ctx, cmd.args, args);
  const recorder = new Recorder(ctx.db);
  const result = await cmd.run({ ...ctx, db: recorder.db() }, caller, args);
  await followOnCalendar(ctx, cmd, caller, args);
  const at = Date.now();
  const summary = (await (cmd.summarize?.(args, result, recorder.look(caller.userId)) ?? cmd.name)).slice(0, 500);
  const agent = caller.actor === 'agent';
  const changes = agent ? await recorder.changes() : [];
  const blocker = agent ? (cmd.irreversible ?? undoBlocker(changes)) : null;
  const touched = [...(cmd.touches?.(args, result) ?? []), ...changes.map((c) => c.docId)].slice(0, 60);
  const activityId = await ctx.db.insert('activity', {
    userId: caller.userId,
    actor: caller.actor,
    actorName: caller.actorName,
    command: cmd.name,
    summary,
    at,
    kind: 'write',
    module: cmd.access.module,
    ...(agent ? { touched, undoable: blocker === null } : {}),
    ...(blocker ? { irreversible: blocker } : {}),
  });
  if (agent) {
    const shown = changes.filter((c) => !UNMARKED.has(c.table)).map((c) => c.docId);
    const ids = [...(cmd.touches?.(args, result) ?? []), ...shown].slice(0, 60);
    await addMark(ctx, { _id: activityId, userId: caller.userId, at, actorName: caller.actorName }, ids);
  }
  if (agent && blocker === null) await storeChanges(ctx, caller.userId, activityId, at, changes);
  return result;
}

export async function runLoggedQuery<A extends PropertyValidators, V extends Returns>(
  ctx: MutationCtx,
  cmd: QueryCommand<A, V>,
  caller: Caller,
  args: ObjectType<A>,
): Promise<Infer<V>> {
  refuseForeignIds(ctx, cmd.args, args);
  const result = await cmd.run(ctx, caller, args);
  await ctx.db.insert('activity', {
    userId: caller.userId,
    actor: caller.actor,
    actorName: caller.actorName,
    command: cmd.name,
    summary: (cmd.summarize?.(args, result) ?? readClause(cmd.name)).slice(0, 500),
    at: Date.now(),
    kind: 'read',
    module: cmd.access.module,
    undoable: false,
  });
  return result;
}

type TableOfId = (id: string) => string | null;

export function foreignId(v: GenericValidator, value: unknown, path: string, tableOfId: TableOfId): string | null {
  if (value === undefined || value === null) return null;
  if (v.kind === 'id') {
    if (v.tableName.startsWith('_') || typeof value !== 'string' || tableOfId(value) === v.tableName) return null;
    return `${path} is not an id from ${v.tableName}`;
  }
  if (v.kind === 'array' && Array.isArray(value)) {
    for (const [i, item] of value.entries()) {
      const problem = foreignId(v.element, item, `${path}[${i}]`, tableOfId);
      if (problem) return problem;
    }
    return null;
  }
  if (v.kind === 'object' && typeof value === 'object') return foreignIdIn(v.fields, value, path, tableOfId);
  if (v.kind === 'record' && typeof value === 'object') {
    for (const [k, item] of Object.entries(value)) {
      const problem = foreignId(v.value, item, `${path}.${k}`, tableOfId);
      if (problem) return problem;
    }
    return null;
  }
  if (v.kind === 'union') {
    const members: GenericValidator[] = v.members;
    const fitting = members.filter((m) => check(m, value, path) === null);
    const problems = fitting.map((m) => foreignId(m, value, path, tableOfId));
    return problems.includes(null) ? null : (problems[0] ?? null);
  }
  return null;
}

export function foreignIdIn(fields: PropertyValidators, value: object, path: string, tableOfId: TableOfId) {
  for (const [key, v] of Object.entries(fields)) {
    const problem = foreignId(v, Reflect.get(value, key), `${path}.${key}`, tableOfId);
    if (problem) return problem;
  }
  return null;
}

function refuseForeignIds(ctx: MutationCtx, fields: PropertyValidators, args: object) {
  const problem = foreignIdIn(fields, args, 'args', (id) => tableOf(ctx.db, id));
  if (problem) fail(problem);
}

export const actionIrreversible = (cmd: ActionCommand<PropertyValidators, Returns>) =>
  cmd.irreversible ?? NOT_UNDOABLE.external;

// ---------------------------------------------------------------------------
// Validator → JSON Schema (for MCP tool listings) and runtime arg validation.

type JsonSchema = Record<string, unknown>;

export function toJsonSchema(validator: GenericValidator): JsonSchema {
  const kind: string = validator.kind;
  switch (validator.kind) {
    case 'string':
      return { type: 'string' };
    case 'id':
      return { type: 'string', description: `${validator.tableName} id` };
    case 'float64':
      return { type: 'number' };
    case 'int64':
      return { type: 'integer' };
    case 'boolean':
      return { type: 'boolean' };
    case 'null':
      return { type: 'null' };
    case 'literal':
      return { const: validator.value };
    case 'array':
      return { type: 'array', items: toJsonSchema(validator.element) };
    case 'object':
      return objectSchema(validator.fields);
    case 'record':
      return { type: 'object', additionalProperties: toJsonSchema(validator.value) };
    case 'union': {
      const members = validator.members as GenericValidator[];
      if (members.every((m) => m.kind === 'literal')) {
        return { type: 'string', enum: members.map((m) => (m as { value: unknown }).value) };
      }
      return { anyOf: members.map(toJsonSchema) };
    }
    case 'any':
      return {};
    case 'bytes':
      return { type: 'string', contentEncoding: 'base64' };
    case 'commitTs':
      return { type: 'integer' };
    default:
      return unknownKind(validator, kind);
  }
}

function unknownKind(_validator: never, kind: string): never {
  return fail(`No rule checks a validator of kind ${kind}.`);
}

export function objectSchema(fields: PropertyValidators): JsonSchema {
  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const [key, v] of Object.entries(fields)) {
    properties[key] = toJsonSchema(v);
    if (v.isOptional !== 'optional') required.push(key);
  }
  return { type: 'object', properties, required, additionalProperties: false };
}

/** Validate untrusted args (from agents) against command validators. Returns error or null. */
export function validateArgs(fields: PropertyValidators, value: unknown): string | null {
  return checkObject(fields, value, 'args');
}

function checkObject(fields: PropertyValidators, value: unknown, path: string): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return `${path} must be an object`;
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!Object.hasOwn(fields, key)) return `${path}.${key} is not a known argument`;
  }
  for (const [key, v] of Object.entries(fields)) {
    const present = record[key] !== undefined;
    if (!present) {
      if (v.isOptional === 'optional') continue;
      return `${path}.${key} is required`;
    }
    const err = check(v, record[key], `${path}.${key}`);
    if (err) return err;
  }
  return null;
}

function check(v: GenericValidator, value: unknown, path: string): string | null {
  const kind: string = v.kind;
  switch (v.kind) {
    case 'string':
    case 'id':
      return typeof value === 'string' ? null : `${path} must be a string`;
    case 'float64':
      return typeof value === 'number' && Number.isFinite(value) ? null : `${path} must be a number`;
    case 'int64':
      return typeof value === 'bigint' || Number.isInteger(value) ? null : `${path} must be an integer`;
    case 'boolean':
      return typeof value === 'boolean' ? null : `${path} must be a boolean`;
    case 'null':
      return value === null ? null : `${path} must be null`;
    case 'literal':
      return value === v.value ? null : `${path} must be ${JSON.stringify(v.value)}`;
    case 'array': {
      if (!Array.isArray(value)) return `${path} must be an array`;
      for (let i = 0; i < value.length; i++) {
        const err = check(v.element, value[i], `${path}[${i}]`);
        if (err) return err;
      }
      return null;
    }
    case 'object':
      return checkObject(v.fields, value, path);
    case 'record': {
      if (typeof value !== 'object' || value === null) return `${path} must be an object`;
      for (const [k, item] of Object.entries(value)) {
        const err = check(v.value, item, `${path}.${k}`);
        if (err) return err;
      }
      return null;
    }
    case 'union': {
      const members = v.members as GenericValidator[];
      return members.some((m) => check(m, value, path) === null) ? null : `${path} does not match any allowed shape`;
    }
    case 'any':
      return null;
    case 'bytes':
      return value instanceof ArrayBuffer ? null : `${path} must be bytes`;
    case 'commitTs':
      return typeof value === 'bigint' ? null : `${path} must be a commit timestamp`;
    default:
      return unknownKind(v, kind);
  }
}
